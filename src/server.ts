import { buildApp } from './api.ts';
import { intFromEnv, required } from './config.ts';
import { createPool } from './db.ts';
import { createApiMetrics, startOpsServer } from './metrics.ts';

const token = required('API_TOKEN');
if (token.length < 16) throw new Error('API_TOKEN must be at least 16 characters');
const pool = createPool(required('DATABASE_URL'));
const metrics = createApiMetrics();
const app = buildApp(pool, token, true, metrics);
const opsPort = intFromEnv('METRICS_PORT', 0);
const ops = opsPort ? startOpsServer({ port: opsPort, registry: metrics.registry }) : undefined;

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    await app.close();
    ops?.close();
    await pool.end();
  });
}

await app.listen({ host: '0.0.0.0', port: intFromEnv('PORT', 3000) });
