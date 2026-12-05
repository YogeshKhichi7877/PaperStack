const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { z } = require('zod');
const regionSchema = z.object({ page: z.number().int().min(1).max(300),
  rect: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]),
}).refine(r => r.rect[2] > r.rect[0] && r.rect[3] > r.rect[1]);
let active = false;
async function renderFigureCrop(buffer, region) {
  const { page, rect } = regionSchema.parse(region);
  if (!Buffer.isBuffer(buffer) || buffer.length > 30 * 1024 * 1024 || buffer.subarray(0, 5).toString() !== '%PDF-') throw Object.assign(new Error('Invalid figure source PDF.'), { statusCode: 422 });
  if (active) throw Object.assign(new Error('A figure is being rendered. Please retry shortly.'), { statusCode: 429 });
  active = true;
  let directory;
  try {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'paperstack-figure-'));
    const input = path.join(directory, 'source.pdf'), output = path.join(directory, 'crop.png');
    await fs.writeFile(input, buffer, { mode: 0o600 });
    await promisify(execFile)(process.execPath, ['--max-old-space-size=256', path.resolve(__dirname, '../scripts/render-figure-crop.js'), input, output, String(page), JSON.stringify(rect)], {
      timeout: 30000, maxBuffer: 1024, windowsHide: true, shell: false,
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: os.tmpdir(), TMP: os.tmpdir() },
    });
    if ((await fs.stat(output)).size > 10 * 1024 * 1024) throw new Error('Image too large');
    const png = await fs.readFile(output);
    if (png.length < 24 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('Invalid PNG');
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    if (!width || !height || width > 1600 || height > 1600) throw new Error('Invalid crop size');
    return { png, width, height };
  } catch (_) { throw Object.assign(new Error('Could not render the saved figure. Check the PDF and region, then retry.'), { statusCode: 422 }); }
  finally {
    active = false;
    if (directory && path.dirname(path.resolve(directory)) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith('paperstack-figure-')) await fs.rm(directory, { recursive: true, force: true });
  }
}
module.exports = { renderFigureCrop };
