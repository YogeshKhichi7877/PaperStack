// Same-origin, lazy-loaded OpenCV. No photo is sent to a third party.
let loading;
export function getVision() {
  if (window.cv?.Mat && window.cv.warpPerspective) return Promise.resolve({ cv: window.cv });
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    let timer, poll, script, settled = false;
    const finish = (error, cv) => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearInterval(poll);
      if (error) { script?.remove(); reject(error); }
      else resolve({ cv }); // Never assimilate an Emscripten thenable.
    };
    let seen;
    const check = () => {
      const cv = window.cv;
      if (cv?.Mat && cv.warpPerspective) return finish(null, cv);
      if (cv && cv !== seen && typeof cv.then === 'function') {
        seen = cv;
        cv.then(value => { if (value?.Mat) finish(null, value); }, () => finish(new Error('OpenCV could not initialize.')));
      }
    };
    timer = setTimeout(() => finish(new Error('Smart crop unavailable. Check the local OpenCV installation.')), 45000);
    poll = setInterval(check, 100);
    if (!window.cv) {
      script = document.createElement('script');
      script.src = `${process.env.PUBLIC_URL || ''}/vendor/opencv.js`;
      script.async = true;
      script.onload = check;
      script.onerror = () => finish(new Error('OpenCV file could not load.'));
      document.head.appendChild(script);
    }
    check();
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}
export const fullCorners = () => [[0,0],[1,0],[1,1],[0,1]];
const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
export function area(p) {
  return Math.abs(p.reduce((s,a,i) => { const b=p[(i+1)%p.length]; return s+a[0]*b[1]-a[1]*b[0]; },0))/2;
}
export function validCorners(p) {
  if (p.length !== 4 || p.some(a => a.length !== 2 || a.some(x => !Number.isFinite(x) || x<0 || x>1))) return false;
  return area(p) > .035 && p.every((a,i) => {
    const b=p[(i+1)%4], c=p[(i+2)%4];
    return dist(a,b)>.045 && (b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]) > .001;
  });
}
function order(points) {
  const cx=points.reduce((s,p)=>s+p[0],0)/4, cy=points.reduce((s,p)=>s+p[1],0)/4;
  const sorted=points.slice().sort((a,b)=>Math.atan2(a[1]-cy,a[0]-cx)-Math.atan2(b[1]-cy,b[0]-cx));
  const start=sorted.reduce((best,p,i)=>p[0]+p[1]<sorted[best][0]+sorted[best][1]?i:best,0);
  return [...sorted.slice(start),...sorted.slice(0,start)];
}
async function canvasFrom(blob, maxEdge=2600) {
  const url=URL.createObjectURL(blob);
  try {
    const img=new Image();
    await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('Could not decode scan.'));img.src=url;});
    const scale=Math.min(1,maxEdge/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d'); if(!ctx) throw new Error('Canvas unavailable.');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}
const dispose = (...items) => items.forEach(m=>m?.delete());
const clearCanvas = canvas => {canvas.width=0;canvas.height=0;};
export async function detectPaper(blob) {
  const {cv}=await getVision();
  const canvas=await canvasFrom(blob,900);
  try { return detectPaperCanvas(cv, canvas); } finally { clearCanvas(canvas); }
}

// Sample original image edges near each proposed side. A threshold mask or
// convex hull is only a proposal: auto-capture requires actual border support.
export function edgeSupport(points, edgeData, width, height) {
  const radius=Math.max(2,Math.round(Math.min(width,height)*.014));
  return points.map((a,i)=>{
    const b=points[(i+1)%4]; let hits=0;
    for(let j=1;j<=24;j++) {
      const t=j/25, x=Math.round((a[0]+(b[0]-a[0])*t)*(width-1)),y=Math.round((a[1]+(b[1]-a[1])*t)*(height-1));
      let found=false;
      for(let dy=-radius;dy<=radius&&!found;dy++)for(let dx=-radius;dx<=radius;dx++){
        const xx=x+dx,yy=y+dy;
        if(dx*dx+dy*dy<=radius*radius && xx>=0 && xx<width && yy>=0 && yy<height && edgeData[yy*width+xx]) {found=true;break;}
      }
      if(found)hits++;
    }
    return hits/24;
  });
}
export function reliableBorder(support) {
  return support.length===4 && Math.min(...support)>=.50 && support.reduce((a,b)=>a+b,0)/4>=.74;
}
function plausible(p,width,height) {
  if(!validCorners(p)||area(p)<.15||area(p)>.96||p.some(a=>a.some(x=>x<.008||x>.992)))return false;
  const q=p.map(([x,y])=>[x*width,y*height]);
  if(!q.every((a,j)=>{const b=q[(j+3)%4],c=q[(j+1)%4],u=[b[0]-a[0],b[1]-a[1]],v=[c[0]-a[0],c[1]-a[1]];return Math.abs((u[0]*v[0]+u[1]*v[1])/(Math.hypot(...u)*Math.hypot(...v)))<.72;}))return false;
  const w=(dist(q[0],q[1])+dist(q[2],q[3]))/2,h=(dist(q[1],q[2])+dist(q[3],q[0]))/2;
  return w/h>.36 && w/h<2.8;
}
// Caller owns canvas. Run fast edge pass first; fall back to low-contrast
// edges and a brightness mask. Never infer missing content from these masks.
export function detectPaperCanvas(cv, canvas) {
  let src,gray,blur,edges,weak,normalized,mask,kernel,lap,mean,sd;
  try {
    const w=canvas.width,h=canvas.height,frameArea=w*h;
    src=cv.imread(canvas);gray=new cv.Mat();blur=new cv.Mat();edges=new cv.Mat();weak=new cv.Mat();
    normalized=new cv.Mat();mask=new cv.Mat();
    cv.cvtColor(src,gray,cv.COLOR_RGBA2GRAY);
    lap=new cv.Mat();mean=new cv.Mat();sd=new cv.Mat();
    cv.Laplacian(gray,lap,cv.CV_64F);cv.meanStdDev(lap,mean,sd);
    const blurry=sd.data64F[0]**2<65;
    cv.GaussianBlur(gray,blur,new cv.Size(5,5),0);
    cv.Canny(blur,weak,20,65); // source border evidence, never morphology-filled
    cv.Canny(blur,edges,45,135);
    kernel=cv.Mat.ones(7,7,cv.CV_8U);
    let best=null;
    function scan(input, strategy, useHull, retrieval = cv.RETR_EXTERNAL) {
      let contours,hierarchy;
      try {
        cv.morphologyEx(input,input,cv.MORPH_CLOSE,kernel);
        contours=new cv.MatVector();hierarchy=new cv.Mat();
        cv.findContours(input,contours,hierarchy,retrieval,cv.CHAIN_APPROX_SIMPLE);
        // Bound the number of expensive approximations even on noisy photos.
        const candidates=[];
        for(let i=0;i<contours.size();i++) {let c;try{c=contours.get(i);const a=cv.contourArea(c)/frameArea;if(a>=.10&&a<=.96)candidates.push([i,a]);}finally{dispose(c);}}
        candidates.sort((a,b)=>b[1]-a[1]);
        for(const [i,fraction] of candidates.slice(0,8)){
          let contour,hull,approx;
          try {
            contour=contours.get(i);let shape=contour;
            if(useHull){hull=new cv.Mat();cv.convexHull(contour,hull,false,true);shape=hull;}
            approx=new cv.Mat();const perimeter=cv.arcLength(shape,true);
            for(const epsilon of [.02,.035,.05]){
              cv.approxPolyDP(shape,approx,epsilon*perimeter,true);
              if(approx.rows!==4||!cv.isContourConvex(approx))continue;
              const d=approx.data32S;
              const p=order(Array.from({length:4},(_,j)=>[d[2*j]/(w-1),d[2*j+1]/(h-1)]));
              if(!plausible(p,w,h))continue;
              const a=area(p),fill=fraction/a;
              if(fill<.72||fill>1.23)continue;
              const support=edgeSupport(p,weak.data,w,h),avg=support.reduce((x,y)=>x+y,0)/4;
              if(avg<.35||Math.min(...support)<.12)continue;
              // Mask and hull suggestions need stricter support for auto capture.
              const reliable=reliableBorder(support)&&(strategy==='edges'||(avg>=.84&&Math.min(...support)>=.65));
              const score=(reliable?2:0)+avg+.35*a;
              if(!best||score>best.score)best={corners:p,reliable,score,strategy};
              break;
            }
          }finally{dispose(contour,hull,approx);}
        }
      }finally{dispose(contours,hierarchy);}
    }
    scan(edges,'edges',false);
    if(!best?.reliable){
      cv.Canny(blur,edges,20,65);
      scan(edges,'weak',true,cv.RETR_LIST);
    }
    if(!best?.reliable){
      cv.equalizeHist(blur,normalized);
      cv.Canny(normalized,edges,30,95);
      scan(edges,'contrast',true);
    }
    if(!best?.reliable){
      cv.threshold(blur,mask,0,255,cv.THRESH_BINARY|cv.THRESH_OTSU);
      scan(mask,'brightness',true);
    }
    if(best){const center=[best.corners.reduce((s,p)=>s+p[0],0)/4,best.corners.reduce((s,p)=>s+p[1],0)/4];best.corners=best.corners.map(p=>p.map((v,i)=>Math.min(1,Math.max(0,center[i]+1.025*(v-center[i])))));}
    return {corners:best?.corners||null,reliable:Boolean(best?.reliable),strategy:best?.strategy||null,blurry};
  }finally{dispose(src,gray,blur,edges,weak,normalized,mask,kernel,lap,mean,sd);}
}
export async function processPaper(blob,corners,mode='natural') {
  if(!validCorners(corners)) throw new Error('Move the four corners into a non-crossing paper outline.');
  const {cv}=await getVision();const canvas=await canvasFrom(blob);
  let src,output,from,to,matrix,gray,bg;
  try {
    src=cv.imread(canvas);
    const points=corners.map(([x,y])=>[x*(canvas.width-1),y*(canvas.height-1)]);
    const w=Math.max(dist(points[0],points[1]),dist(points[2],points[3]));
    const h=Math.max(dist(points[0],points[3]),dist(points[1],points[2]));
    const s=Math.min(1,2600/Math.max(w,h));const width=Math.max(2,Math.round(w*s)+1),height=Math.max(2,Math.round(h*s)+1);
    from=cv.matFromArray(4,1,cv.CV_32FC2,points.flat());
    to=cv.matFromArray(4,1,cv.CV_32FC2,[0,0,width-1,0,width-1,height-1,0,height-1]);
    matrix=cv.getPerspectiveTransform(from,to);output=new cv.Mat();
    cv.warpPerspective(src,output,matrix,new cv.Size(width,height),cv.INTER_LINEAR,cv.BORDER_REPLICATE);
    if(mode==='clean'||mode==='gray'){
      gray=new cv.Mat();bg=new cv.Mat();cv.cvtColor(output,gray,cv.COLOR_RGBA2GRAY);
      const k=Math.max(3,Math.min(101,Math.floor(Math.min(width,height)/18)|1));
      cv.GaussianBlur(gray,bg,new cv.Size(k,k),0);
      const data=output.data,lum=gray.data,background=bg.data;
      for(let i=0;i<lum.length;i++){
        // Bounded local illumination correction. No hard thresholding or invented detail.
        const gain=Math.min(1.45,Math.max(.96,224/Math.max(100,background[i])));
        for(let c=0;c<3;c++){const value=mode==='gray'?lum[i]:data[i*4+c];data[i*4+c]=Math.min(255,Math.max(0,Math.round(value*gain)));}
      }
    }
    cv.imshow(canvas,output);
    return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Scan export failed.')),'image/jpeg',.94));
  } finally {dispose(src,output,from,to,matrix,gray,bg);clearCanvas(canvas);}
}
