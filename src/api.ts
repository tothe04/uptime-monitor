import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { requestLogFormat } from './config.ts';
import type { Pool } from './db.ts';
import type { ApiMetrics } from './metrics.ts';
import { buildInfo } from './version.ts';

const httpUrl = { type: 'string', maxLength: 2000, pattern: '^https?://[^\\s]+$' };

const monitorBody = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'url', 'webhookUrl'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 100 },
    url: httpUrl,
    webhookUrl: httpUrl,
    intervalSeconds: { type: 'integer', minimum: 5, maximum: 3600, default: 30 },
    failureThreshold: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
  },
};

interface MonitorBody {
  name: string;
  url: string;
  webhookUrl: string;
  intervalSeconds: number;
  failureThreshold: number;
}

const idParams = {
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1, maximum: 2147483647 } },
};
type IdRoute = { Params: { id: number } };

const digest = (value: string) => createHash('sha256').update(value).digest();

export function buildApp(pool: Pool, apiToken: string, logger = true, metrics?: ApiMetrics): FastifyInstance {
  const app = Fastify({ logger: logger ? requestLogFormat : false });
  const expected = digest(`Bearer ${apiToken}`);

  if (metrics) {
    app.addHook('onResponse', async (request, reply) => {
      // The route pattern, not the URL: a label per id would create unbounded series.
      const route = request.routeOptions.url ?? 'unmatched';
      metrics.requests.observe({ method: request.method, route, status: reply.statusCode }, reply.elapsedTime / 1000);
    });
  }

  // Probes arrive every few seconds; only their failures are worth a log line.
  const quiet = { logLevel: 'warn' as const };
  app.get('/healthz', quiet, async () => ({ status: 'ok' }));
  app.get('/version', async () => buildInfo);
  app.get('/readyz', quiet, async (_request, reply) => {
    try {
      await pool.query('SELECT 1 FROM monitors LIMIT 1');
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  app.register(
    async (api) => {
      api.addHook('onRequest', async (request, reply) => {
        if (!timingSafeEqual(digest(request.headers.authorization ?? ''), expected)) {
          return reply.code(401).send({ error: 'unauthorized' });
        }
      });

      api.post<{ Body: MonitorBody }>('/monitors', { schema: { body: monitorBody } }, async (request, reply) => {
        const b = request.body;
        const { rows } = await pool.query(
          `INSERT INTO monitors (name, url, webhook_url, interval_seconds, failure_threshold)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [b.name, b.url, b.webhookUrl, b.intervalSeconds, b.failureThreshold],
        );
        return reply.code(201).send(rows[0]);
      });

      api.get('/monitors', async () => (await pool.query('SELECT * FROM monitors ORDER BY id')).rows);

      api.delete<IdRoute>('/monitors/:id', { schema: { params: idParams } }, async (request, reply) => {
        const { rowCount } = await pool.query('DELETE FROM monitors WHERE id = $1', [request.params.id]);
        return reply.code(rowCount ? 204 : 404).send();
      });

      api.get<IdRoute>('/monitors/:id/checks', { schema: { params: idParams } }, async (request) => {
        const { rows } = await pool.query(
          'SELECT * FROM checks WHERE monitor_id = $1 ORDER BY id DESC LIMIT 50',
          [request.params.id],
        );
        return rows;
      });

      api.get('/incidents', async () => (await pool.query('SELECT * FROM incidents ORDER BY id DESC LIMIT 100')).rows);

      api.get('/deliveries', async () => (await pool.query('SELECT * FROM deliveries ORDER BY id DESC LIMIT 100')).rows);

      // Recovery path: re-queue a dead-lettered notification.
      api.post<IdRoute>('/deliveries/:id/retry', { schema: { params: idParams } }, async (request, reply) => {
        const { rows } = await pool.query(
          `UPDATE deliveries SET status = 'pending', attempts = 0, next_attempt_at = now()
           WHERE id = $1 AND status = 'dead' RETURNING *`,
          [request.params.id],
        );
        return rows[0] ?? reply.code(409).send({ error: 'delivery not found or not dead' });
      });
    },
    { prefix: '/api' },
  );

  return app;
}
