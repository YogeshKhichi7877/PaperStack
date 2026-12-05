const test = require('node:test');
const assert = require('node:assert/strict');
const { loadImage, createCanvas } = require('@napi-rs/canvas');
const { renderFigureCrop } = require('./figureCropRenderer');
function pdf(rotation = 0) {
  const stream = '1 0 0 rg 0 0 400 500 re f';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Rotate ${rotation} /Resources << >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let out = '%PDF-1.4\n'; const offsets = [];
  objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
  const start = Buffer.byteLength(out); out += 'xref\n0 5\n0000000000 65535 f \n';
  offsets.forEach(offset => { out += `${String(offset).padStart(10, '0')} 00000 n \n`; });
  return Buffer.from(out + `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
}
test('real isolated renderer crops source pixels, including rotated pages', async () => {
  for (const rotation of [0, 90]) {
    const result = await renderFigureCrop(pdf(rotation), { page: 1, rect: [0.1, 0.1, 0.9, 0.5] });
    assert.equal(result.width, rotation ? 800 : 640); assert.equal(result.height, rotation ? 320 : 400);
    const image = await loadImage(result.png), canvas = createCanvas(result.width, result.height);
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    assert.deepEqual([...context.getImageData(10, 10, 1, 1).data], [255, 0, 0, 255]);
  }
});
test('corrupt source, missing page and invalid rectangle fail without producing an attachment', async () => {
  await assert.rejects(renderFigureCrop(Buffer.from('%PDF-broken'), { page: 1, rect: [0, 0, 1, 1] }), { statusCode: 422 });
  await assert.rejects(renderFigureCrop(pdf(), { page: 2, rect: [0, 0, 1, 1] }), { statusCode: 422 });
  await assert.rejects(renderFigureCrop(pdf(), { page: 1, rect: [1, 0, 0, 1] }));
});
