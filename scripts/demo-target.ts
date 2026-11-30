// Local stand-in for a monitored service and a webhook receiver.
import { createServer } from 'node:http';

let serviceUp = true;
let webhookUp = true;
const received: unknown[] = [];

createServer(async (req, res) => {
  const reply = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };
  const route = `${req.method} ${req.url}`;
  if (route === 'GET /service') return reply(serviceUp ? 200 : 500, { up: serviceUp });
  if (route === 'POST /service/down') return reply(200, { up: (serviceUp = false) });
  if (route === 'POST /service/up') return reply(200, { up: (serviceUp = true) });
  if (route === 'POST /webhook/down') return reply(200, { up: (webhookUp = false) });
  if (route === 'POST /webhook/up') return reply(200, { up: (webhookUp = true) });
  if (route === 'GET /webhook') return reply(200, received);
  if (route === 'POST /webhook') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    if (!webhookUp) return reply(503, { error: 'receiver down' });
    try {
      received.push(JSON.parse(Buffer.concat(chunks).toString()));
    } catch {
      return reply(400, { error: 'invalid JSON' });
    }
    return reply(200, { ok: true });
  }
  return reply(404, { error: 'not found' });
}).listen(4000, '0.0.0.0');

process.on('SIGTERM', () => process.exit(0));
