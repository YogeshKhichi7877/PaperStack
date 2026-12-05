const test = require('node:test');
const assert = require('node:assert/strict');
const { safeDiagnostics } = require('./documentParserService');
test('parser diagnostics are bounded and redact configured credentials and URLs', t => {
  process.env.DI_TEST_SECRET = 'private-example-secret';
  t.after(() => delete process.env.DI_TEST_SECRET);
  const text = safeDiagnostics('x'.repeat(12000) + ' private-example-secret https://example.com/token?key=secret');
  assert.ok(text.length <= 8192);
  assert.equal(text.includes('private-example-secret'), false);
  assert.equal(text.includes('https://'), false);
  assert.match(text, /redacted/);
});
