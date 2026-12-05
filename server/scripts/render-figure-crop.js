// Fixed child-process entry point. No credentials, URLs or uploaded filenames.
const fs = require('node:fs/promises');
const { PDFParse } = require('pdf-parse');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
async function main() {
  const [input, output, pageText, rectangle] = process.argv.slice(2);
  const page = Number(pageText), rect = JSON.parse(rectangle);
  const parser = new PDFParse({ data: await fs.readFile(input), isEvalSupported: false });
  try {
    const info = await parser.getInfo({ parsePageInfo: true });
    const geometry = info.pages.find(item => item.pageNumber === page);
    if (!geometry || info.total > 300 || ![geometry.width, geometry.height].every(n => Number.isFinite(n) && n > 0 && n <= 14400)) throw new Error('Invalid page');
    const scale = Math.min(2, 1600 / Math.max(geometry.width, geometry.height));
    const result = await parser.getScreenshot({ partial: [page], scale, imageBuffer: true, imageDataUrl: false });
    const rendered = result.pages[0];
    if (!rendered || rendered.pageNumber !== page || rendered.width > 1600 || rendered.height > 1600) throw new Error('Invalid render');
    const image = await loadImage(Buffer.from(rendered.data));
    const x = Math.floor(rect[0] * image.width), y = Math.floor(rect[1] * image.height);
    const width = Math.ceil(rect[2] * image.width) - x, height = Math.ceil(rect[3] * image.height) - y;
    const canvas = createCanvas(width, height);
    canvas.getContext('2d').drawImage(image, x, y, width, height, 0, 0, width, height);
    await fs.writeFile(output, canvas.toBuffer('image/png'), { mode: 0o600 });
  } finally { await parser.destroy(); }
}
main().catch(() => { process.exitCode = 1; });
