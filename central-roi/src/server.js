import http from 'node:http';
import { readFileSync } from 'node:fs';
import { openDb } from './db.js';
import { seed, seedDemo } from './seed.js';
import * as d from './domain.js';

export function createApp(db) {
  return async (req, res) => {
    const send = (s, b) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(readFileSync(new URL('../public/index.html', import.meta.url))); }
      let body = {}; if (req.method === 'POST') { let s = ''; for await (const c of req) s += c; body = s ? JSON.parse(s) : {}; }
      const m = d.auth(db, (req.headers.authorization ?? '').replace('Bearer ', ''));
      let r;
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/dashboard$/)))
        return send(200, d.dashboard(db, d.projectFor(db, m, r[1]), url.searchParams.get('from') ?? '0000', url.searchParams.get('to') ?? '9999'));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/summary$/)))
        return send(200, d.summary(db, d.projectFor(db, m, r[1]), url.searchParams.get('from'), url.searchParams.get('to')));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/details$/)))
        return send(200, d.details(db, d.projectFor(db, m, r[1]), url.searchParams.get('from'), url.searchParams.get('to')));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/sales$/)) && req.method === 'POST')
        return send(200, d.ingestSale(db, d.projectFor(db, m, r[1], true), body));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/pix$/)) && req.method === 'POST')
        return send(201, d.addPix(db, m, d.projectFor(db, m, r[1], true), body));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/pix\/(\d+)\/review$/)) && req.method === 'POST')
        return send(200, d.reviewPix(db, m, d.projectFor(db, m, r[1], true), r[2], body.status));
      if (url.pathname === '/api/projects')
        return send(200, db.prepare('SELECT id,name,tz FROM project WHERE workspace_id=?').all(m.workspace_id));
      send(404, { error: 'not found' });
    } catch (e) { send(e.status ?? 500, { error: e.message }); }
  };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(process.env.DB ?? ':memory:');
  if (!db.prepare('SELECT 1 FROM workspace').get()) { seed(db); seedDemo(db); }
  http.createServer(createApp(db)).listen(process.env.PORT ?? 3000, () => console.log('Central ROI on :' + (process.env.PORT ?? 3000)));
}
