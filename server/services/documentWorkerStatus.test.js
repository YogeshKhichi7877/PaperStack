const test = require('node:test');
const assert = require('node:assert/strict');
const { workerStatus, HEARTBEAT_KEY } = require('./documentQueueService');
test('worker health distinguishes current, expired, missing and unavailable workers', async () => {
  const provider = value => async () => ({ client: Promise.resolve({ get: async key => { assert.equal(key, HEARTBEAT_KEY); return value; } }) });
  assert.equal((await workerStatus(provider(String(Date.now())))).ready, true);
  assert.equal((await workerStatus(provider(String(Date.now() - 60000)))).state, 'worker_offline');
  assert.equal((await workerStatus(provider(null))).ready, false);
  assert.equal((await workerStatus(async () => { throw new Error('secret connection string'); })).state, 'queue_unavailable');
});
