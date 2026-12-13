import { createMonitoringService } from '../electron/monitoringService.js';

const STATE_KEY = 'stockmate:simulator:state';

/**
 * Optional Upstash Redis / Vercel KV REST store so simulator state persists
 * reliably across Vercel serverless cold starts and instances.
 * Falls back to in-memory state on warm instances if env vars are not set.
 */
function createStateStore() {
  const restUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const restToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';

  if (!restUrl || !restToken) {
    return {
      async get() {
        return globalThis.__stockmateSimulatorState || null;
      },
      async set(snapshot) {
        globalThis.__stockmateSimulatorState = snapshot;
      },
    };
  }

  const base = restUrl.replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${restToken}`,
    'Content-Type': 'application/json',
  };

  return {
    async get() {
      const res = await fetch(`${base}/get/${encodeURIComponent(STATE_KEY)}`, { headers });
      if (!res.ok) return globalThis.__stockmateSimulatorState || null;
      const data = await res.json();
      if (!data || !data.result) return null;
      return typeof data.result === 'string' ? JSON.parse(data.result) : data.result;
    },
    async set(snapshot) {
      globalThis.__stockmateSimulatorState = snapshot;
      await fetch(`${base}/set/${encodeURIComponent(STATE_KEY)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(JSON.stringify(snapshot)),
      });
    },
  };
}

const monitoringService = createMonitoringService({
  appVersion: '1.3.0',
  checkDb: async () => ({ connected: true }),
  stateStore: createStateStore(),
});

export default async function handler(req, res) {
  return monitoringService.handleRequest(req, res);
}
