import http from 'node:http';
import { readFileSync } from 'node:fs';
import { openDb } from './db.js';
import { seed, seedDemo } from './seed.js';
import * as d from './domain.js';
import * as c from './campaigns.js';
import * as st from './settings.js';
import * as an from './analytics.js';

export function createApp(db) {
  return async (req, res) => {
    const send = (s, b) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(readFileSync(new URL('../public/index.html', import.meta.url))); }
      if (url.pathname === '/t.js') { res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=300' }); return res.end(readFileSync(new URL('../public/t.js', import.meta.url))); }
      let body = {}, raw = ''; if (req.method === 'POST') { for await (const ch of req) raw += ch; body = raw && (req.headers['content-type'] ?? '').includes('json') ? JSON.parse(raw) : {}; }
      if (req.method === 'POST' && (r = url.pathname.match(/^\/collect\/(\d+)$/))) { res.setHeader('access-control-allow-origin', '*'); return send(200, an.collect(db, r[1], JSON.parse(raw || '{}'))); }
      const m = d.auth(db, (req.headers.authorization ?? '').replace('Bearer ', ''));
      let r;
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/dashboard$/)))
        return send(200, d.dashboard(db, d.projectFor(db, m, r[1]), url.searchParams.get('from') ?? '0000', url.searchParams.get('to') ?? '9999'));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/summary$/)))
        return send(200, d.summary(db, d.projectFor(db, m, r[1]), url.searchParams.get('from'), url.searchParams.get('to')));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/campaigns$/)))
        return send(200, c.listEntities(db, d.projectFor(db, m, r[1]), url.searchParams.get('level') ?? 'campaign', url.searchParams.get('from'), url.searchParams.get('to')));
      if ((r = url.pathname.match(/^\/api\/projects\/(\d+)\/import\/meta-csv$/)) && req.method === 'POST')
        return send(200, c.importMetaCsv(db, d.projectFor(db, m, r[1], true), raw));
      const P = (re, w) => (r = url.pathname.match(re)) && d.projectFor(db, m, r[1], w);
      let pj; const F = url.searchParams.get('from'), T = url.searchParams.get('to');
      if (req.method === 'GET' && (pj = P(/^\/api\/projects\/(\d+)\/creatives$/))) return send(200, c.creatives(db, pj, F, T, Number(url.searchParams.get('min_roas') ?? 1.5), Number(url.searchParams.get('min_sales') ?? 1)));
      if (req.method === 'GET' && (pj = P(/^\/api\/projects\/(\d+)\/offers$/))) return send(200, an.offers(db, pj, F, T));
      if (req.method === 'GET' && (pj = P(/^\/api\/projects\/(\d+)\/pages$/))) return send(200, an.pages(db, pj, F, T));
      if (req.method === 'GET' && (pj = P(/^\/api\/projects\/(\d+)\/finance$/))) return send(200, an.finance(db, pj, F, T));
      if (req.method === 'POST' && (pj = P(/^\/api\/projects\/(\d+)\/costs$/, true))) return send(201, an.addCost(db, m, pj, body));
      if (req.method === 'POST' && (pj = P(/^\/api\/projects\/(\d+)\/costs\/(\d+)\/delete$/, true))) return send(200, an.deleteCost(db, m, pj, r[2]));
      if (req.method === 'GET' && (pj = P(/^\/api\/projects\/(\d+)\/settings$/))) return send(200, { ...st.tagStatus(db, pj), url_template: st.URL_TEMPLATE });
      if (req.method === 'POST' && (pj = P(/^\/api\/projects\/(\d+)\/tag$/, true))) return send(200, st.setTag(db, m, pj, body.tag));
      if (req.method === 'POST' && (pj = P(/^\/api\/projects\/(\d+)\/import\/sales-csv\/preview$/, true))) return send(200, st.previewSalesCsv(raw));
      if (req.method === 'POST' && (pj = P(/^\/api\/projects\/(\d+)\/import\/sales-csv$/, true))) return send(200, st.importSalesCsv(db, m, pj, raw));
      if (req.method === 'GET' && (pj = P(/^\/api\/projects\/(\d+)\/attribution$/))) return send(200, st.listAttribution(db, pj, url.searchParams.get('filter')));
      if (req.method === 'POST' && (pj = P(/^\/api\/projects\/(\d+)\/attribution\/(\d+)$/, true))) return send(200, st.attributeManual(db, m, pj, r[2], body.ad));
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
