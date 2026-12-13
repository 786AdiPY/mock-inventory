import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const VALID_SERVICES = ['inventory', 'billing', 'purchases', 'returns', 'finance'];
const MIN_LATENCY_MS = 1000;
const MAX_LATENCY_MS = 10000;
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Loads key=value pairs from a local .env file into process.env without
 * overriding variables already set in the environment.
 */
export function loadEnvFile(envPath) {
  try {
    if (!envPath || !fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // Non-fatal: fall back to existing process.env
  }
}

function utcNow() {
  return new Date().toISOString();
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Secret',
  });
  res.end(body);
}

function readJsonBody(req) {
  if (req.body !== undefined) {
    if (req.body && typeof req.body === 'object') {
      return Promise.resolve(req.body);
    }
    if (typeof req.body === 'string') {
      try {
        const parsed = JSON.parse(req.body);
        return Promise.resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        return Promise.reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    }
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function timingSafeSecretMatch(provided, expected) {
  if (!provided || !expected) return false;
  const h1 = crypto.createHash('sha256').update(String(provided)).digest();
  const h2 = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function extractAdminSecret(req) {
  const headerSecret = req.headers['x-admin-secret'];
  if (typeof headerSecret === 'string' && headerSecret.trim()) {
    return headerSecret.trim();
  }
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function delay(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Creates a modular HTTP health monitoring & downtime simulation service.
 */
export function createMonitoringService({
  getDb,
  checkDb,
  stateStore,
  appVersion = '1.3.0',
  getAdminSecret = () => process.env.STOCKMATE_ADMIN_SECRET || process.env.ADMIN_SECRET || '',
} = {}) {
  const startedAtMs = Date.now();

  const simulator = {
    mode: 'healthy', // 'healthy' | 'full_outage' | 'partial_outage'
    disabledServices: new Set(),
    latencyMs: 0,
    reason: null,
    updatedAt: utcNow(),
  };

  async function syncFromStore() {
    if (!stateStore || typeof stateStore.get !== 'function') return;
    try {
      const saved = await stateStore.get();
      if (!saved || typeof saved !== 'object') return;
      if (['healthy', 'full_outage', 'partial_outage'].includes(saved.mode)) {
        simulator.mode = saved.mode;
      }
      simulator.disabledServices = new Set(
        Array.isArray(saved.disabledServices)
          ? saved.disabledServices.filter((s) => VALID_SERVICES.includes(s))
          : []
      );
      simulator.latencyMs = Number.isFinite(Number(saved.latencyMs)) ? Number(saved.latencyMs) : 0;
      simulator.reason = typeof saved.reason === 'string' ? saved.reason : null;
      simulator.updatedAt = typeof saved.updatedAt === 'string' ? saved.updatedAt : utcNow();
    } catch {
      // Fall back to in-memory state if external store is unreachable
    }
  }

  async function persistToStore() {
    if (!stateStore || typeof stateStore.set !== 'function') return;
    try {
      await stateStore.set(getSimulatorSnapshot());
    } catch {
      // Non-fatal
    }
  }

  async function checkDatabase() {
    if (typeof checkDb === 'function') {
      try {
        return await checkDb();
      } catch {
        return { connected: false };
      }
    }
    try {
      const db = typeof getDb === 'function' ? getDb() : null;
      if (!db || db.open === false) {
        return { connected: false };
      }
      const row = db.prepare('SELECT 1 AS ok').get();
      return { connected: Boolean(row && row.ok === 1) };
    } catch {
      return { connected: false };
    }
  }

  function buildServiceStates(dbConnected) {
    const services = {};
    for (const svc of VALID_SERVICES) {
      const isDown = !dbConnected || simulator.mode === 'full_outage' || simulator.disabledServices.has(svc);
      services[svc] = isDown ? 'down' : 'up';
    }
    return services;
  }

  function getSimulatorSnapshot() {
    return {
      mode: simulator.mode,
      disabledServices: Array.from(simulator.disabledServices),
      latencyMs: simulator.latencyMs,
      latencySeconds: Number((simulator.latencyMs / 1000).toFixed(2)),
      reason: simulator.reason,
      updatedAt: simulator.updatedAt,
    };
  }

  function parseLatencyInput(body) {
    if (body.latencyMs !== undefined) {
      const ms = Number(body.latencyMs);
      if (!Number.isFinite(ms) || ms < MIN_LATENCY_MS || ms > MAX_LATENCY_MS) {
        return { error: `latencyMs must be between ${MIN_LATENCY_MS} and ${MAX_LATENCY_MS}` };
      }
      return { ms: Math.round(ms) };
    }
    if (body.latencySeconds !== undefined) {
      const sec = Number(body.latencySeconds);
      if (!Number.isFinite(sec) || sec < 1 || sec > 10) {
        return { error: 'latencySeconds must be between 1 and 10' };
      }
      return { ms: Math.round(sec * 1000) };
    }
    return { ms: null };
  }

  async function handleRequest(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Secret',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const rawPath = url.searchParams.get('__path') || url.pathname;
    const pathname = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const method = (req.method || 'GET').toUpperCase();
    const uptimeSeconds = Math.floor((Date.now() - startedAtMs) / 1000);

    // 1. Process Liveness — always stays operational during simulated outages
    if (method === 'GET' && pathname === '/health/live') {
      return sendJson(res, 200, {
        status: 'alive',
        service: 'stockmate',
        version: appVersion,
        uptimeSeconds,
        timestamp: utcNow(),
      });
    }

    // 2. Application & Database Readiness
    if (method === 'GET' && pathname === '/health/ready') {
      await syncFromStore();
      await delay(simulator.latencyMs);
      const dbState = await checkDatabase();
      const isReady = dbState.connected && simulator.mode !== 'full_outage';
      return sendJson(res, isReady ? 200 : 503, {
        status: isReady ? 'ready' : 'not_ready',
        service: 'stockmate',
        database: dbState.connected ? 'up' : 'down',
        degraded: simulator.mode === 'partial_outage',
        latencySimulatedMs: simulator.latencyMs,
        timestamp: utcNow(),
      });
    }

    // 3. Overall Application Health (primary SLA probe target)
    if (method === 'GET' && pathname === '/health') {
      await syncFromStore();
      await delay(simulator.latencyMs);
      const dbState = await checkDatabase();
      const services = buildServiceStates(dbState.connected);
      const anyServiceDown = Object.values(services).some((s) => s === 'down');
      const isHealthy = dbState.connected && simulator.mode === 'healthy' && !anyServiceDown;

      let status = 'healthy';
      if (!dbState.connected || simulator.mode === 'full_outage') {
        status = 'unhealthy';
      } else if (simulator.mode === 'partial_outage' || anyServiceDown) {
        status = 'degraded';
      }

      return sendJson(res, isHealthy ? 200 : 503, {
        status,
        service: 'stockmate',
        version: appVersion,
        uptimeSeconds,
        checks: {
          database: dbState.connected ? 'up' : 'down',
          ...services,
        },
        latencySimulatedMs: simulator.latencyMs,
        ...(simulator.reason && !isHealthy ? { reason: simulator.reason } : {}),
        timestamp: utcNow(),
      });
    }

    // 4. Current Service Status
    if (method === 'GET' && pathname === '/status') {
      await syncFromStore();
      await delay(simulator.latencyMs);
      const dbState = await checkDatabase();
      const services = buildServiceStates(dbState.connected);
      const anyDown = !dbState.connected || Object.values(services).some((s) => s === 'down');

      return sendJson(res, anyDown ? 503 : 200, {
        status: !dbState.connected || simulator.mode === 'full_outage'
          ? 'outage'
          : anyDown
            ? 'degraded'
            : 'operational',
        service: 'stockmate',
        version: appVersion,
        uptimeSeconds,
        database: dbState.connected ? 'up' : 'down',
        services,
        latencySimulatedMs: simulator.latencyMs,
        timestamp: utcNow(),
      });
    }

    // 5. Protected Admin Simulator Controls
    if (pathname.startsWith('/admin/')) {
      const configuredSecret = getAdminSecret();
      if (!configuredSecret) {
        return sendJson(res, 503, {
          error: 'Simulator admin secret is not configured on the server.',
          timestamp: utcNow(),
        });
      }

      const providedSecret = extractAdminSecret(req);
      if (!timingSafeSecretMatch(providedSecret, configuredSecret)) {
        return sendJson(res, 401, {
          error: 'Unauthorized: invalid or missing admin secret.',
          timestamp: utcNow(),
        });
      }

      if (method === 'GET' && pathname === '/admin/simulator-status') {
        await syncFromStore();
        return sendJson(res, 200, {
          service: 'stockmate',
          simulator: getSimulatorSnapshot(),
          timestamp: utcNow(),
        });
      }

      if (method === 'POST' && pathname === '/admin/recover') {
        simulator.mode = 'healthy';
        simulator.disabledServices.clear();
        simulator.latencyMs = 0;
        simulator.reason = null;
        simulator.updatedAt = utcNow();
        await persistToStore();

        return sendJson(res, 200, {
          status: 'recovered',
          simulator: getSimulatorSnapshot(),
          timestamp: utcNow(),
        });
      }

      if (method === 'POST' && pathname === '/admin/simulate-downtime') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return sendJson(res, err.statusCode || 400, {
            error: err.message,
            timestamp: utcNow(),
          });
        }

        const type = String(body.type || '').toLowerCase();
        const reason = typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim().slice(0, 200)
          : null;

        if (!['full', 'partial', 'latency'].includes(type)) {
          return sendJson(res, 400, {
            error: "Invalid 'type'. Expected one of: 'full', 'partial', 'latency'.",
            timestamp: utcNow(),
          });
        }

        const latencyParsed = parseLatencyInput(body);
        if (latencyParsed.error) {
          return sendJson(res, 400, {
            error: latencyParsed.error,
            timestamp: utcNow(),
          });
        }

        if (type === 'full') {
          simulator.mode = 'full_outage';
          simulator.disabledServices = new Set(VALID_SERVICES);
          simulator.latencyMs = latencyParsed.ms ?? 0;
          simulator.reason = reason || 'Simulated full application outage';
        } else if (type === 'partial') {
          const requested = Array.isArray(body.services)
            ? body.services.map((s) => String(s).toLowerCase().trim())
            : [];
          const invalid = requested.filter((s) => !VALID_SERVICES.includes(s));
          if (requested.length === 0 || invalid.length > 0) {
            return sendJson(res, 400, {
              error: `Invalid or empty 'services'. Valid options: ${VALID_SERVICES.join(', ')}`,
              timestamp: utcNow(),
            });
          }
          simulator.mode = 'partial_outage';
          simulator.disabledServices = new Set(requested);
          simulator.latencyMs = latencyParsed.ms ?? 0;
          simulator.reason = reason || `Simulated partial outage (${requested.join(', ')})`;
        } else if (type === 'latency') {
          if (latencyParsed.ms === null) {
            return sendJson(res, 400, {
              error: 'Provide latencySeconds (1-10) or latencyMs (1000-10000).',
              timestamp: utcNow(),
            });
          }
          simulator.latencyMs = latencyParsed.ms;
          simulator.reason = reason || `Simulated latency (${latencyParsed.ms}ms)`;
        }

        simulator.updatedAt = utcNow();
        await persistToStore();
        return sendJson(res, 200, {
          status: 'simulation_active',
          simulator: getSimulatorSnapshot(),
          timestamp: utcNow(),
        });
      }
    }

    return sendJson(res, 404, {
      error: 'Not Found',
      timestamp: utcNow(),
    });
  }

  let server = null;

  function start({
    port = Number(process.env.STOCKMATE_MONITOR_PORT) || 4100,
    host = process.env.STOCKMATE_MONITOR_HOST || '0.0.0.0',
  } = {}) {
    return new Promise((resolve) => {
      if (server) return resolve({ server, port, host });
      server = http.createServer((req, res) => {
        handleRequest(req, res).catch(() => {
          if (!res.headersSent) {
            sendJson(res, 500, { error: 'Internal monitoring error', timestamp: utcNow() });
          }
        });
      });

      server.on('error', (err) => {
        console.warn(`[monitoring] HTTP server error on ${host}:${port}:`, err.message);
        resolve({ server: null, error: err });
      });

      server.listen(port, host, () => {
        const addr = server.address();
        const actualPort = addr && typeof addr === 'object' ? addr.port : port;
        console.log(`[monitoring] Health service listening on http://${host}:${actualPort}`);
        resolve({ server, port: actualPort, host });
      });
    });
  }

  function stop() {
    return new Promise((resolve) => {
      if (!server) return resolve();
      const s = server;
      server = null;
      s.close(() => resolve());
    });
  }

  return {
    start,
    stop,
    handleRequest,
    getSimulatorSnapshot,
  };
}
