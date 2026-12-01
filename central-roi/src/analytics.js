import { tx } from './db.js';
import { dashboard } from './domain.js';
const L = "'-3 hours'", paid = `EXISTS(SELECT 1 FROM money_event e WHERE e.order_id=o.id AND e.kind='payment')`;
const err = (m, s = 400) => Object.assign(new Error(m), { status: s });

// Ofertas e bumps: vendas/receita por item, adesão de bump/upsell sobre pedidos com front
export function offers(db, project, from, to) {
  const items = db.prepare(`SELECT i.sku, i.kind, COUNT(*) sales, SUM(i.amount_cents) revenue FROM order_item i JOIN orders o ON o.id=i.order_id
    WHERE o.project_id=? AND date(o.created_at,${L}) BETWEEN ? AND ? AND ${paid} GROUP BY i.sku, i.kind ORDER BY revenue DESC`).all(project.id, from, to);
  const fronts = db.prepare(`SELECT COUNT(DISTINCT o.id) n FROM orders o JOIN order_item i ON i.order_id=o.id AND i.kind='front' WHERE o.project_id=? AND date(o.created_at,${L}) BETWEEN ? AND ? AND ${paid}`).get(project.id, from, to).n;
  const total = items.reduce((a, i) => a + i.revenue, 0);
  return { front_orders: fronts, total_cents: total, items: items.map(i => ({ ...i, share: total ? i.revenue / total : null, attach_rate: i.kind !== 'front' && fronts ? i.sales / fronts : null })) };
}

// Rastreador próprio: eventos de página (público, sem PII)
export function collect(db, projectId, ev) {
  const p = db.prepare('SELECT id FROM project WHERE id=?').get(Number(projectId)); if (!p) throw err('projeto inválido', 404);
  if (!['page_view', 'initiate_checkout', 'lead'].includes(ev.type) || !ev.session || !ev.url) throw err('evento inválido');
  let u; try { u = new URL(ev.url); } catch { throw err('url inválida'); }
  const q = u.searchParams, canon = `${u.hostname}${u.pathname.replace(/\/$/, '') || '/'}`;
  db.prepare('INSERT INTO track_event(project_id,session,type,url,utm_source,utm_campaign,utm_content,at) VALUES(?,?,?,?,?,?,?,?)')
    .run(p.id, String(ev.session).slice(0, 64), ev.type, canon, q.get('utm_source'), q.get('utm_campaign'), q.get('utm_content'), new Date().toISOString());
  return { ok: true };
}
export function pages(db, project, from, to, minVisits = 20) {
  const rows = db.prepare(`SELECT url, COUNT(DISTINCT CASE WHEN type='page_view' THEN session END) visits,
      COUNT(DISTINCT CASE WHEN type='initiate_checkout' THEN session END) checkouts FROM track_event
    WHERE project_id=? AND date(at,${L}) BETWEEN ? AND ? GROUP BY url ORDER BY visits DESC`).all(project.id, from, to)
    .map(r => ({ ...r, domain: r.url.split('/')[0], rate: r.visits ? r.checkouts / r.visits : null, low_sample: r.visits < minVisits }));
  const best = rows.filter(r => !r.low_sample && r.rate != null).sort((a, b) => b.rate - a.rate)[0] ?? null;
  return { min_visits: minVisits, items: rows, best };
}

// Financeiro gerencial: custos fixos rateados por dia, impostos % sobre bruto, margem e ponto de equilíbrio
export function addCost(db, member, project, c) {
  if (!['fixed_monthly', 'once', 'tax_pct'].includes(c.kind) || !c.name) throw err('custo inválido');
  if (c.kind === 'tax_pct' ? !(c.pct > 0 && c.pct < 100) : !(c.amount_cents > 0)) throw err('valor inválido');
  return tx(db, () => {
    const r = db.prepare('INSERT INTO cost(project_id,name,kind,amount_cents,pct,day) VALUES(?,?,?,?,?,?) RETURNING *').get(project.id, String(c.name).slice(0, 80), c.kind, c.amount_cents ?? null, c.pct ?? null, c.day ?? null);
    db.prepare('INSERT INTO audit_log(workspace_id,member_id,action,entity,entity_id,detail,at) VALUES(?,?,?,?,?,?,?)').run(project.workspace_id, member.id, 'create', 'cost', r.id, JSON.stringify(c), new Date().toISOString());
    return r;
  });
}
export function deleteCost(db, member, project, id) {
  const r = db.prepare('DELETE FROM cost WHERE id=? AND project_id=? RETURNING *').get(Number(id), project.id); if (!r) throw err('custo não encontrado', 404);
  db.prepare('INSERT INTO audit_log(workspace_id,member_id,action,entity,entity_id,detail,at) VALUES(?,?,?,?,?,?,?)').run(project.workspace_id, member.id, 'delete', 'cost', r.id, JSON.stringify(r), new Date().toISOString());
  return { ok: true };
}
export function finance(db, project, from, to) {
  const m = dashboard(db, project, from, to).money, days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  const costs = db.prepare('SELECT * FROM cost WHERE project_id=? ORDER BY kind, name').all(project.id);
  const fixed = Math.round(costs.filter(c => c.kind === 'fixed_monthly').reduce((a, c) => a + c.amount_cents, 0) * days / 30);
  const once = costs.filter(c => c.kind === 'once' && c.day >= from && c.day <= to).reduce((a, c) => a + c.amount_cents, 0);
  const taxPct = costs.filter(c => c.kind === 'tax_pct').reduce((a, c) => a + c.pct, 0), taxes = Math.round(m.gross_cents * taxPct / 100);
  const result = m.net_cents - m.spend_cents - fixed - once - taxes;
  // ponto de equilíbrio: faturamento líquido mínimo p/ cobrir mídia + fixos, dado o peso de impostos sobre o bruto (≈ líquido)
  const keep = 1 - taxPct / 100, breakeven = keep > 0 ? Math.round((m.spend_cents + fixed + once) / keep) : null;
  return { days, gross_cents: m.gross_cents, fees_cents: m.fees_cents, refunds_cents: m.refunds_cents, net_cents: m.net_cents, spend_cents: m.spend_cents,
    fixed_cents: fixed, once_cents: once, tax_pct: taxPct, taxes_cents: taxes, result_cents: result, margin: m.net_cents ? result / m.net_cents : null,
    breakeven_revenue_cents: breakeven, breakeven_roas: m.spend_cents && breakeven ? breakeven / m.spend_cents : null,
    refund_rate: m.gross_cents ? m.refunds_cents / m.gross_cents : null, costs };
}
