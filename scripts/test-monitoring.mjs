import assert from 'node:assert/strict';
import { createMonitoringService } from '../electron/monitoringService.js';

let dbConnected = true;
const mockDb = {
  open: true,
  prepare: () => ({
    get: () => (dbConnected ? { ok: 1 } : null),
  }),
};

const secret = 'test-breachback-secret-123';
process.env.STOCKMATE_ADMIN_SECRET = secret;

const svc = createMonitoringService({
  getDb: () => (dbConnected ? mockDb : null),
  appVersion: '1.3.0-test',
});

const { port } = await svc.start({ port: 0, host: '127.0.0.1' });
const baseUrl = `http://127.0.0.1:${port}`;

async function reqJson(path, opts = {}) {
  const start = Date.now();
  const res = await fetch(`${baseUrl}${path}`, opts);
  const elapsedMs = Date.now() - start;
  const body = await res.json();
  return { status: res.status, body, elapsedMs };
}

try {
  // 1. Healthy baseline
  const h1 = await reqJson('/health');
  assert.equal(h1.status, 200);
  assert.equal(h1.body.status, 'healthy');
  assert.ok(h1.body.timestamp.endsWith('Z'));
  assert.equal(h1.body.checks.database, 'up');

  const live1 = await reqJson('/health/live');
  assert.equal(live1.status, 200);
  assert.equal(live1.body.status, 'alive');

  const ready1 = await reqJson('/health/ready');
  assert.equal(ready1.status, 200);
  assert.equal(ready1.body.status, 'ready');

  const st1 = await reqJson('/status');
  assert.equal(st1.status, 200);
  assert.equal(st1.body.status, 'operational');

  // 2. Auth enforcement
  const unauth = await reqJson('/admin/simulator-status');
  assert.equal(unauth.status, 401);

  const wrongAuth = await reqJson('/admin/simulator-status', {
    headers: { 'X-Admin-Secret': 'wrong' },
  });
  assert.equal(wrongAuth.status, 401);

  // 3. Full outage
  const fullOut = await reqJson('/admin/simulate-downtime', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify({ type: 'full', reason: 'Maintenance drill' }),
  });
  assert.equal(fullOut.status, 200);
  assert.equal(fullOut.body.simulator.mode, 'full_outage');

  const hFull = await reqJson('/health');
  assert.equal(hFull.status, 503);
  assert.equal(hFull.body.status, 'unhealthy');

  const rFull = await reqJson('/health/ready');
  assert.equal(rFull.status, 503);

  const liveFull = await reqJson('/health/live');
  assert.equal(liveFull.status, 200, '/health/live must stay 200 during full outage');

  // 4. Partial outage
  const partialOut = await reqJson('/admin/simulate-downtime', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Secret': secret,
    },
    body: JSON.stringify({ type: 'partial', services: ['billing', 'finance'] }),
  });
  assert.equal(partialOut.status, 200);

  const hPartial = await reqJson('/health');
  assert.equal(hPartial.status, 503);
  assert.equal(hPartial.body.status, 'degraded');
  assert.equal(hPartial.body.checks.billing, 'down');
  assert.equal(hPartial.body.checks.finance, 'down');
  assert.equal(hPartial.body.checks.inventory, 'up');

  const stPartial = await reqJson('/status');
  assert.equal(stPartial.status, 503);
  assert.equal(stPartial.body.services.purchases, 'up');

  // 5. Recovery
  const rec = await reqJson('/admin/recover', {
    method: 'POST',
    headers: { 'X-Admin-Secret': secret },
  });
  assert.equal(rec.status, 200);
  assert.equal(rec.body.status, 'recovered');

  const hRec = await reqJson('/health');
  assert.equal(hRec.status, 200);
  assert.equal(hRec.body.status, 'healthy');

  // 6. Latency simulation (1s)
  const lat = await reqJson('/admin/simulate-downtime', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Secret': secret,
    },
    body: JSON.stringify({ type: 'latency', latencySeconds: 1 }),
  });
  assert.equal(lat.status, 200);

  const hLat = await reqJson('/health');
  assert.equal(hLat.status, 200);
  assert.ok(hLat.elapsedMs >= 950, `Expected >=950ms latency, got ${hLat.elapsedMs}ms`);

  // Recover again
  await reqJson('/admin/recover', {
    method: 'POST',
    headers: { 'X-Admin-Secret': secret },
  });

  // 7. DB disconnected check
  dbConnected = false;
  const hDbDown = await reqJson('/health');
  assert.equal(hDbDown.status, 503);
  assert.equal(hDbDown.body.checks.database, 'down');

  const liveDbDown = await reqJson('/health/live');
  assert.equal(liveDbDown.status, 200);

  console.log('ALL_MONITORING_TESTS_PASSED');
} finally {
  await svc.stop();
}
