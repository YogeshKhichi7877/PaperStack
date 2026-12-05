const test = require('node:test');
const assert = require('node:assert/strict');
const { validateFigureSource } = require('./figureSourceValidation');

function pdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << >> >>'];
  let out = '%PDF-1.4\n'; const offsets = [];
  objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
  const start = Buffer.byteLength(out);
  out += 'xref\n0 4\n0000000000 65535 f \n';
  offsets.forEach(offset => { out += `${String(offset).padStart(10, '0')} 00000 n \n`; });
  return Buffer.from(out + `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
}
test('actual PDF parser accepts an existing page and rejects a nonexistent page', async () => {
  assert.deepEqual(await validateFigureSource(pdf(), 1), { pageCount: 1 });
  await assert.rejects(validateFigureSource(pdf(), 2), /does not exist/);
});
test('actual parser rejects corrupt PDF bytes', async () => {
  await assert.rejects(validateFigureSource(Buffer.from('%PDF-broken'), 1), { statusCode: 422 });
});
test('rejects invalid inputs before starting the parser', async () => {
  class Forbidden { constructor() { assert.fail('Parser must not start'); } }
  for (const [buffer, page] of [[Buffer.from('no'), 1], [pdf(), 0], [pdf(), 1.5], [pdf(), 301], [Buffer.alloc(30 * 1024 * 1024 + 1), 1]]) {
    await assert.rejects(validateFigureSource(buffer, page, { Parser: Forbidden }), { statusCode: 422 });
  }
});
test('releases parser resources on valid, out-of-range and unreadable sources', async () => {
  for (const total of [1, 0, 301, NaN, '1', null]) {
    let destroyed = 0;
    class Parser { async getInfo() { return { total }; } async destroy() { destroyed++; } }
    if (total === 1) await validateFigureSource(pdf(), 1, { Parser });
    else await assert.rejects(validateFigureSource(pdf(), 1, { Parser }), { statusCode: 422 });
    assert.equal(destroyed, 1);
  }
  let destroyed = 0;
  class Locked { async getInfo() { throw new Error('Password required'); } async destroy() { destroyed++; } }
  await assert.rejects(validateFigureSource(pdf(), 1, { Parser: Locked }), /unencrypted/);
  assert.equal(destroyed, 1);
});
