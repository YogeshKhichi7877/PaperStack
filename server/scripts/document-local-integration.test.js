const test = require('node:test');
const assert = require('node:assert/strict');
const { targets, run } = require('./document-local-integration');
test('integration endpoints are fixed loopback addresses with isolated generated namespaces', () => {
  const config = targets('a'.repeat(32));
  assert.equal(config.redis.host, '127.0.0.1'); assert.equal(config.redis.port, 6388);
  assert.equal(config.mongo, `mongodb://127.0.0.1:27028/paperstack_di_test_${'a'.repeat(32)}?directConnection=true&replicaSet=rs0`);
  assert.equal(config.queue, `paperstack-di-test-${'a'.repeat(32)}`);
  assert.notEqual(config.queue, 'paperstack-documents-v1');
});
test('invalid namespaces cannot target application resources', () => {
  for (const token of ['', 'production', '../app', 'a'.repeat(33)]) assert.throws(() => targets(token), /INVALID_TEST_NAMESPACE/);
});
test('no connection is attempted without explicit local-only invocation', async () => {
  for (const args of [[], ['--local-only', '--url', 'production'], ['--production']]) {
    await assert.rejects(run(args), /USE_EXPLICIT_LOCAL_ONLY_FLAG/);
  }
});
