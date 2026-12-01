import { tx } from './db.js';
const now = () => new Date().toISOString();
export class Forbidden extends Error { constructor(m = 'forbidden') { super(m); this.status = 403; } }
const WRITE = new Set(['owner', 'admin', 'operator']);

export function auth(db, token) {
  const m = db.prepare('SELECT * FROM member WHERE token=?').get(token ?? '');
  if (!m) throw Object.assign(new Error('unauthenticated'), { status: 401 });
  return m;
}
export function projectFor(db, member, projectId, write = false) {
  const p = db.prepare('SELECT * FROM project WHERE id=? AND workspace_id=?').get(Number(projectId), member.workspace_id);
  if (!p) throw new Forbidden('project not in workspace');
  if (write && !WRITE.has(member.role)) throw new Forbidden('read-only role');
  return p;
}
const audit = (db, p, member, action, entity, id, detail) =>
  db.prepare('INSERT INTO audit_log(workspace_id,member_id,action,entity,entity_id,detail,at) VALUES(?,?,?,?,?,?,?)')
    .run(p.workspace_id, member?.id ?? null, action, entity, id ?? null, detail ? JSON.stringify(detail) : null, now());

/** Normalized sale event (output of a provider adapter). Idempotent and order-tolerant. */
export function ingestSale(db, project, ev) {
  return tx(db, () => {
    const ins = db.prepare(`INSERT INTO webhook_received(project_id,provider,event_key,payload,received_at) VALUES(?,?,?,?,?)
      ON CONFLICT DO UPDATE SET attempts=attempts+1 RETURNING attempts`).get(project.id, ev.provider, ev.event_key, JSON.stringify(ev), now());
    if (ins.attempts > 1) return { duplicate: true };
    let o = db.prepare('SELECT * FROM orders WHERE project_id=? AND provider=? AND external_id=?').get(project.id, ev.provider, ev.order_id);
    if (!o) {
      o = db.prepare(`INSERT INTO orders(project_id,provider,external_id,status,status_at,method,utm_source,utm_campaign,utm_content,created_at) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING *`)
        .get(project.id, ev.provider, ev.order_id, ev.status, ev.at, ev.method ?? null, ev.utm_source ?? null, ev.utm_campaign ?? null, ev.utm_content ?? null, ev.at);
      for (const it of ev.items ?? []) db.prepare('INSERT INTO order_item(order_id,sku,kind,amount_cents) VALUES(?,?,?,?)').run(o.id, it.sku, it.kind ?? 'front', it.amount_cents);
    } else if (ev.at >= o.status_at) {
      db.prepare('UPDATE orders SET status=?,status_at=? WHERE id=?').run(ev.status, ev.at, o.id);
    }
    const money = db.prepare('INSERT OR IGNORE INTO money_event(order_id,kind,amount_cents,at,event_key) VALUES(?,?,?,?,?)');
    if (ev.paid_cents) money.run(o.id, 'payment', ev.paid_cents, ev.at, ev.event_key);
    if (ev.fee_cents) money.run(o.id, 'fee', ev.fee_cents, ev.at, ev.event_key);
    if (ev.refund_cents) money.run(o.id, 'refund', ev.refund_cents, ev.at, ev.event_key);
    return { duplicate: false, order_id: o.id };
  });
}

export function addPix(db, member, project, { amount_cents, paid_at, payer }) {
  return tx(db, () => {
    const dup = db.prepare(`SELECT o.id FROM orders o JOIN money_event m ON m.order_id=o.id AND m.kind='payment'
      WHERE o.project_id=? AND m.amount_cents=? AND abs(julianday(m.at)-julianday(?))<1 LIMIT 1`).get(project.id, amount_cents, paid_at);
    const r = db.prepare('INSERT INTO pix_manual(project_id,amount_cents,paid_at,payer,duplicate_of_order) VALUES(?,?,?,?,?) RETURNING *')
      .get(project.id, amount_cents, paid_at, payer ?? null, dup?.id ?? null);
    audit(db, project, member, 'create', 'pix_manual', r.id, { amount_cents, paid_at });
    return r;
  });
}
export function reviewPix(db, member, project, pixId, status) {
  if (!['confirmed', 'rejected'].includes(status)) throw Object.assign(new Error('invalid status'), { status: 400 });
  return tx(db, () => {
    const pix = db.prepare('SELECT * FROM pix_manual WHERE id=? AND project_id=?').get(Number(pixId), project.id);
    if (!pix) throw new Forbidden('pix not in project');
    if (pix.status !== 'pending') throw Object.assign(new Error('already reviewed'), { status: 409 });
    let orderId = null;
    if (status === 'confirmed') {
      const o = db.prepare(`INSERT INTO orders(project_id,provider,external_id,status,status_at,method,created_at) VALUES(?,'pix_manual',?,'paid',?,'pix',?) RETURNING id`)
        .get(project.id, `pix-${pix.id}`, pix.paid_at, pix.paid_at);
      db.prepare(`INSERT INTO money_event(order_id,kind,amount_cents,at,event_key) VALUES(?,'payment',?,?,?)`).run(o.id, pix.amount_cents, pix.paid_at, `pix-${pix.id}`);
      orderId = o.id;
    }
    db.prepare('UPDATE pix_manual SET status=?,order_id=? WHERE id=?').run(status, orderId, pix.id);
    audit(db, project, member, 'review', 'pix_manual', pix.id, { from: pix.status, to: status });
    return { ...pix, status, order_id: orderId };
  });
}

const rate = (n, d) => (d ? n / d : null);
export function dashboard(db, project, from, to) {
  const m = db.prepare(`SELECT
     COALESCE(SUM(CASE WHEN m.kind='payment' THEN m.amount_cents END),0) gross,
     COALESCE(SUM(CASE WHEN m.kind='fee' THEN m.amount_cents END),0) fees,
     COALESCE(SUM(CASE WHEN m.kind='refund' THEN m.amount_cents END),0) refunds,
     COUNT(DISTINCT CASE WHEN m.kind='payment' THEN o.id END) paid_orders,
     COUNT(DISTINCT CASE WHEN m.kind='payment' AND o.utm_source IS NULL THEN o.id END) no_utm
   FROM orders o JOIN money_event m ON m.order_id=o.id WHERE o.project_id=? AND date(m.at,'-3 hours') BETWEEN ? AND ?`).get(project.id, from, to);
  // one capture per day: the most recent one, so two snapshots of the same day are never summed
  const a = db.prepare(`SELECT COALESCE(SUM(spend_cents),0) spend, SUM(impressions) impressions, SUM(clicks) clicks, SUM(visits) visits, SUM(checkouts) checkouts, SUM(purchases) purchases
    FROM ad_insight i WHERE project_id=? AND day BETWEEN ? AND ? AND captured_at=(SELECT MAX(captured_at) FROM ad_insight j WHERE j.project_id=i.project_id AND j.day=i.day)`).get(project.id, from, to);
  const net = m.gross - m.fees - m.refunds;
  const pendingPix = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount_cents),0) c FROM pix_manual WHERE project_id=? AND status='pending'`).get(project.id);
  return {
    range: { from, to, tz: project.tz },
    money: { gross_cents: m.gross, fees_cents: m.fees, refunds_cents: m.refunds, net_cents: net, spend_cents: a.spend, profit_cents: net - a.spend,
      roas_cash: rate(net, a.spend), cpa_confirmed_cents: m.paid_orders ? Math.round(a.spend / m.paid_orders) : null,
      paid_orders: Number(m.paid_orders), orders_without_utm: Number(m.no_utm) },
    funnel: { impressions: a.impressions, clicks: a.clicks, visits: a.visits, checkouts: a.checkouts, purchases: a.purchases,
      ctr: rate(a.clicks, a.impressions), connect_rate: rate(a.visits, a.clicks), page_cvr: rate(a.checkouts, a.visits), checkout_cvr: rate(a.purchases, a.checkouts) },
    pending_pix: { count: Number(pendingPix.n), amount_cents: pendingPix.c },
  };
}

// Resumo: período + período anterior equivalente + série horária (fuso do projeto, BRT fixo -3h por ora)
const shiftDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export function summary(db, project, from, to) {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  const cur = dashboard(db, project, from, to), prev = dashboard(db, project, shiftDays(from, -days), shiftDays(to, -days));
  const ord = db.prepare(`SELECT COUNT(*) n, SUM(EXISTS(SELECT 1 FROM money_event m WHERE m.order_id=o.id AND m.kind='payment')) paid
    FROM orders o WHERE project_id=? AND date(created_at,'-3 hours') BETWEEN ? AND ?`).get(project.id, from, to);
  const recovered = db.prepare(`SELECT COALESCE(SUM(amount_cents),0) c FROM pix_manual WHERE project_id=? AND status='confirmed' AND date(paid_at,'-3 hours') BETWEEN ? AND ?`).get(project.id, from, to).c;
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, spend: 0, revenue: 0 }));
  if (days === 1) {
    for (const r of db.prepare(`SELECT CAST(strftime('%H',hour_at,'-3 hours') AS INT) h, SUM(spend_cents) c FROM spend_hourly WHERE project_id=? AND date(hour_at,'-3 hours')=? GROUP BY h`).all(project.id, from)) hours[r.h].spend = r.c;
    for (const r of db.prepare(`SELECT CAST(strftime('%H',m.at,'-3 hours') AS INT) h, SUM(CASE m.kind WHEN 'payment' THEN m.amount_cents ELSE -m.amount_cents END) c
      FROM money_event m JOIN orders o ON o.id=m.order_id WHERE o.project_id=? AND date(m.at,'-3 hours')=? GROUP BY h`).all(project.id, from)) hours[r.h].revenue = r.c;
  }
  const no_funnel = db.prepare(`SELECT DISTINCT i.sku FROM order_item i JOIN orders o ON o.id=i.order_id WHERE o.project_id=? AND o.utm_source IS NULL AND date(o.created_at,'-3 hours') BETWEEN ? AND ?`).all(project.id, from, to).map(r => r.sku);
  return { ...cur, previous: { profit_cents: prev.money.profit_cents, spend_cents: prev.money.spend_cents, net_cents: prev.money.net_cents, roas_cash: prev.money.roas_cash },
    approval: ord.n ? Number(ord.paid) / ord.n : null, recovered_whatsapp_cents: recovered, hourly: days === 1 ? hours : null, products_without_funnel: no_funnel };
}

// Abas Funis / Dinheiro / Horários / Vendas
const L = "'-3 hours'";
export function details(db, project, from, to) {
  const P = [project.id, from, to];
  const s = summary(db, project, from, to), m = s.money;
  const methods = Object.fromEntries(['pix', 'card', 'boleto'].map(k => [k, { total: 0, paid: 0 }]));
  for (const r of db.prepare(`SELECT method, COUNT(*) total, SUM(EXISTS(SELECT 1 FROM money_event e WHERE e.order_id=o.id AND e.kind='payment')) paid
    FROM orders o WHERE project_id=? AND date(created_at,${L}) BETWEEN ? AND ? AND method IS NOT NULL GROUP BY method`).all(...P)) methods[r.method] = { total: r.total, paid: Number(r.paid) };
  const kinds = db.prepare(`SELECT i.kind, COUNT(*) n, SUM(i.amount_cents) c FROM order_item i JOIN orders o ON o.id=i.order_id
    WHERE o.project_id=? AND date(o.created_at,${L}) BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM money_event e WHERE e.order_id=o.id AND e.kind='payment') GROUP BY i.kind`).all(...P);
  const heat = db.prepare(`SELECT CAST(strftime('%w',created_at,${L}) AS INT) wd, CAST(strftime('%H',created_at,${L}) AS INT) h, COUNT(*) n
    FROM orders o WHERE project_id=? AND date(created_at,${L}) BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM money_event e WHERE e.order_id=o.id AND e.kind='payment') GROUP BY wd,h`).all(...P);
  const daily = db.prepare(`WITH d AS (SELECT date(e.at,${L}) day, o.id oid, e.kind, e.amount_cents c FROM money_event e JOIN orders o ON o.id=e.order_id WHERE o.project_id=? AND date(e.at,${L}) BETWEEN ? AND ?)
    SELECT day, COUNT(DISTINCT CASE WHEN kind='payment' THEN oid END) sales, SUM(CASE WHEN kind='refund' THEN 1 ELSE 0 END) refunds,
      SUM(CASE kind WHEN 'payment' THEN c ELSE -c END) net,
      (SELECT COUNT(*) FROM order_item i WHERE i.kind='bump' AND i.order_id IN (SELECT oid FROM d d2 WHERE d2.day=d.day AND d2.kind='payment')) bumps
    FROM d GROUP BY day`).all(...P);
  const spendDay = Object.fromEntries(db.prepare(`SELECT day, spend_cents c FROM ad_insight i WHERE project_id=? AND day BETWEEN ? AND ?
    AND captured_at=(SELECT MAX(captured_at) FROM ad_insight j WHERE j.project_id=i.project_id AND j.day=i.day)`).all(...P).map(r => [r.day, r.c]));
  const days = [...new Set([...daily.map(r => r.day), ...Object.keys(spendDay)])].sort().reverse().map(day => {
    const r = daily.find(x => x.day === day) ?? { sales: 0, refunds: 0, net: 0, bumps: 0 }, sp = spendDay[day] ?? 0;
    return { day, sales: r.sales, bumps: r.bumps, refunds: r.refunds, net_cents: r.net, spend_cents: sp, profit_cents: r.net - sp, roas: sp ? r.net / sp : null };
  });
  const recent = db.prepare(`SELECT o.external_id, o.created_at, o.status, o.method, o.utm_source, (SELECT GROUP_CONCAT(sku,' + ') FROM order_item WHERE order_id=o.id) items,
    (SELECT SUM(CASE kind WHEN 'payment' THEN amount_cents ELSE -amount_cents END) FROM money_event WHERE order_id=o.id) net_cents
    FROM orders o WHERE project_id=? AND date(created_at,${L}) BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 50`).all(...P);
  const bands = s.hourly ? Array.from({ length: 8 }, (_, b) => { const hs = s.hourly.slice(b * 3, b * 3 + 3), sp = hs.reduce((a, x) => a + x.spend, 0), rv = hs.reduce((a, x) => a + x.revenue, 0);
    return { from: b * 3, to: b * 3 + 3, spend: sp, revenue: rv, roas: sp ? rv / sp : null }; }) : null;
  return { range: s.range, money: m, hourly: s.hourly,
    funnels: [{ name: project.name, sales: m.paid_orders, net_cents: m.net_cents, spend_cents: m.spend_cents, profit_cents: m.profit_cents, roas: m.roas_cash, cpa_cents: m.cpa_confirmed_cents }],
    flow: { sold: m.gross_cents, fees: m.fees_cents + m.refunds_cents, net: m.net_cents, traffic: m.spend_cents, profit: m.profit_cents },
    methods, kinds, ticket_cents: m.paid_orders ? Math.round(m.net_cents / m.paid_orders) : null,
    heat, bands, losing_spend_share: bands ? (() => { const t = bands.reduce((a, b) => a + b.spend, 0); return t ? bands.filter(b => b.revenue < b.spend).reduce((a, b) => a + b.spend, 0) / t : null; })() : null,
    days, recent };
}
