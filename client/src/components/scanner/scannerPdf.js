import wordmark from './paperstack-wordmark.png';

export const A4 = [595.28, 841.89];
export const FOOTER = 75;
export function pageLayout(imageWidth, imageHeight) {
  if (![imageWidth,imageHeight].every(v => Number.isFinite(v) && v > 0)) throw new Error('Invalid scan dimensions.');
  const [width,height] = imageWidth > imageHeight ? [...A4].reverse() : A4;
  const margin = 12, contentHeight = height - margin - FOOTER;
  const scale = Math.min((width-2*margin)/imageWidth,contentHeight/imageHeight);
  const iw=imageWidth*scale, ih=imageHeight*scale;
  return {width,height,image:{x:(width-iw)/2,y:FOOTER+(contentHeight-ih)/2,width:iw,height:ih},brand:{x:width-margin-288,y:7,width:288,height:60}};
}
function loadLogo() {
  return new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('PaperStack logo could not load. Refresh and retry.'));
    image.src = wordmark;
  });
}
// Raster footer intentionally avoids adding a misleading PDF text layer.
async function makeFooter(doc, logo, index, count) {
  const canvas=document.createElement('canvas'); canvas.width=576; canvas.height=120;
  try {
    const ctx=canvas.getContext('2d'); if(!ctx) throw new Error('PDF branding unavailable.');
    ctx.fillStyle='#087e8b'; ctx.fillRect(1,7,5,105);
    const logoWidth=260, logoHeight=logoWidth*logo.naturalHeight/logo.naturalWidth;
    ctx.drawImage(logo,20,7,logoWidth,logoHeight);
    ctx.fillStyle='#087e8b';ctx.font='600 23px Arial, sans-serif';ctx.fillText('Scanned with PaperStack',20,87);
    ctx.fillStyle='#52676c';ctx.font='20px Arial, sans-serif';ctx.fillText('paperstack.co.in',20,112);
    ctx.textAlign='right';ctx.fillText(`${index+1} / ${count}`,564,112);
    const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Could not create PDF footer.')),'image/png'));
    return { image: await doc.embedPng(await blob.arrayBuffer()), blob };
  } finally {canvas.width=canvas.height=0;}
}
export async function makePdf(pages) {
  if(!pages.length || pages.length>4) throw new Error('Select 1–4 pages.');
  const {PDFDocument}=await import('pdf-lib');
  const doc=await PDFDocument.create(); const logo=await loadLogo();
  doc.setTitle('PaperStack scanned examination paper');
  doc.setCreator('PaperStack Scanner');
  const previews=[];
  for(let i=0;i<pages.length;i++) {
    const image=await doc.embedJpg(await pages[i].blob.arrayBuffer());
    const layout=pageLayout(image.width,image.height);
    const page=doc.addPage([layout.width,layout.height]);
    page.drawImage(image,layout.image);
    const footer=await makeFooter(doc,logo,i,pages.length);
    page.drawImage(footer.image,layout.brand);
    previews.push({layout, content:pages[i].blob, footer:footer.blob});
  }
  const bytes=await doc.save();
  if(bytes.length>30*1024*1024) throw new Error('PDF exceeds the 30 MB analysis limit. Remove pages or use smaller images.');
  return {file:new File([bytes],`PaperStack-scan-${Date.now()}.pdf`,{type:'application/pdf'}), previews};
}
