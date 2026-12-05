const { PDFParse } = require('pdf-parse');

const invalid = message => Object.assign(new Error(message), { statusCode: 422 });
// Inspect the exact hash-checked bytes; no OCR, AI, storage write or text extraction.
async function validateFigureSource(buffer, page, { Parser = PDFParse } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length > 30 * 1024 * 1024 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw invalid('Figure source must be a valid PDF of at most 30 MB.');
  }
  if (!Number.isInteger(page) || page < 1 || page > 300) throw invalid('Invalid figure page.');
  let parser;
  try {
    parser = new Parser({ data: buffer });
    const info = await parser.getInfo();
    if (!Number.isInteger(info.total) || info.total < 1 || info.total > 300) throw invalid('Figure source must contain 1–300 pages.');
    if (page > info.total) throw invalid('The selected figure page does not exist in this PDF. Reopen the preview.');
    return { pageCount: info.total };
  } catch (error) {
    if (error.statusCode === 422) throw error;
    throw invalid('The figure source could not be read. Use a valid, unencrypted PDF.');
  } finally {
    if (parser) await parser.destroy();
  }
}
module.exports = { validateFigureSource };
