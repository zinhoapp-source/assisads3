import { tx } from './db.js';
import { ingestSale } from './domain.js';
const now = () => new Date().toISOString();
export const URL_TEMPLATE = 'utm_source=FB&utm_campaign={{campaign.name}}|{{campaign.id}}&utm_medium={{adset.name}}|{{adset.id}}&utm_content={{ad.name}}|{{ad.id}}&utm_term={{placement}}';

// Tags: campanhas com [TAG] no nome pertencem ao funil do projeto
export function setTag(db, member, project, tag) {
  tag = String(tag ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!tag) throw Object.assign(new Error('tag vazia'), { status: 400 });
  db.prepare('UPDATE project SET tag=? WHERE id=?').run(tag, project.id);
  db.prepare('INSERT INTO audit_log(workspace_id,member_id,action,entity,entity_id,detail,at) VALUES(?,?,?,?,?,?,?)').run(project.workspace_id, member.id, 'set_tag', 'project', project.id, JSON.stringify({ tag }), now());
  return tagStatus(db, { ...project, tag });
}
export function tagStatus(db, project) {
  const camps = db.prepare(`SELECT name FROM ad_entity WHERE project_id=? AND level='campaign' ORDER BY name`).all(project.id).map(r => r.name);
  const has = n => project.tag && n.toUpperCase().includes(`[${project.tag}]`);
  return { tag: project.tag, tagged: camps.filter(has), untagged: camps.filter(n => !has(n)) };
}

// Importar vendas por planilha (id;data;valor;taxa;status;forma;produto;utm_source;utm_campaign;utm_content)
const num = v => { v = String(v ?? '').trim(); if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.'); return Number(v.replace(/[^\d.-]/g, '')) || 0; };
const ALIAS = { id: ['id', 'pedido', 'transacao', 'transação', 'order_id'], at: ['data', 'date', 'created_at', 'data da venda'], amount: ['valor', 'amount', 'total', 'valor bruto'],
  fee: ['taxa', 'fee', 'taxas'], status: ['status', 'situação', 'situacao'], method: ['forma', 'pagamento', 'método', 'metodo', 'method'], product: ['produto', 'product', 'oferta'],
  utm_source: ['utm_source'], utm_campaign: ['utm_campaign'], utm_content: ['utm_content'] };
const PAID = /^(paid|pago|aprovad[oa]|approved|completo|complete)$/i, REFUND = /^(refunded|reembolsad[oa]|estornad[oa])$/i;
const METHOD = v => /pix/i.test(v) ? 'pix' : /cart|card|cr[eé]dito/i.test(v) ? 'card' : /boleto/i.test(v) ? 'boleto' : null;
export function previewSalesCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim()), sep = (lines[0].match(/;/g) || []).length >= (lines[0].match(/,/g) || []).length ? ';' : ',';
  const head = lines[0].split(sep).map(h => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  const I = Object.fromEntries(Object.entries(ALIAS).map(([k, a]) => [k, head.findIndex(h => a.includes(h))]));
  const missing = ['id', 'at', 'amount'].filter(k => I[k] < 0);
  const rows = lines.slice(1).map((l, n) => { const c = l.split(sep).map(x => x.trim().replace(/^"|"$/g, '')), g = k => (I[k] >= 0 ? c[I[k]] : '');
    let at = g('at'); const br = at.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/); if (br) at = `${br[3]}-${br[2]}-${br[1]}T${br[4] ?? '12'}:${br[5] ?? '00'}:00-03:00`;
    const t = Date.parse(at), st = g('status') || 'pago';
    const r = { line: n + 2, id: g('id'), at: isNaN(t) ? null : new Date(t).toISOString(), amount_cents: Math.round(num(g('amount')) * 100), fee_cents: Math.round(num(g('fee')) * 100),
      status: PAID.test(st) ? 'paid' : REFUND.test(st) ? 'refunded' : 'pending', method: METHOD(g('method')), product: g('product') || 'Produto', utm_source: g('utm_source') || null, utm_campaign: g('utm_campaign') || null, utm_content: g('utm_content') || null };
    r.error = !r.id ? 'sem id' : !r.at ? 'data inválida' : r.amount_cents <= 0 ? 'valor inválido' : null; return r; });
  return { missing, rows, ok: rows.filter(r => !r.error).length, errors: rows.filter(r => r.error) };
}
export function importSalesCsv(db, member, project, text) {
  const pv = previewSalesCsv(text);
  if (pv.missing.length) throw Object.assign(new Error('faltam colunas: ' + pv.missing.join(', ')), { status: 400 });
  let created = 0, duplicates = 0;
  for (const r of pv.rows.filter(r => !r.error)) {
    const res = ingestSale(db, project, { provider: 'csv', event_key: `csv-${r.id}-${r.status}`, order_id: r.id, status: r.status, at: r.at, method: r.method,
      utm_source: r.utm_source, utm_campaign: r.utm_campaign, utm_content: r.utm_content, items: [{ sku: r.product, amount_cents: r.amount_cents }],
      paid_cents: r.status !== 'pending' ? r.amount_cents : 0, fee_cents: r.status !== 'pending' ? r.fee_cents : 0, refund_cents: r.status === 'refunded' ? r.amount_cents : 0 });
    res.duplicate ? duplicates++ : created++;
  }
  autoAttribute(db, project);
  return { created, duplicates, errors: pv.errors };
}

// Atribuição: utm_content|utm_campaign contendo nome ou id do anúncio/campanha → automático; senão pendente até manual
export function autoAttribute(db, project) {
  const ents = db.prepare(`SELECT level, ext_id, name FROM ad_entity WHERE project_id=? ORDER BY CASE level WHEN 'ad' THEN 0 WHEN 'adset' THEN 1 ELSE 2 END`).all(project.id);
  const pend = db.prepare(`SELECT id, utm_campaign, utm_content FROM orders WHERE project_id=? AND attribution IS NULL AND (utm_campaign IS NOT NULL OR utm_content IS NOT NULL)`).all(project.id);
  const upd = db.prepare(`UPDATE orders SET attributed_ad=?, attribution='auto' WHERE id=?`); let n = 0;
  for (const o of pend) { const hay = `${o.utm_content ?? ''}|${o.utm_campaign ?? ''}`.toLowerCase();
    const hit = ents.find(e => hay.includes(e.name.toLowerCase()) || hay.includes(e.ext_id.toLowerCase().split('›').pop()));
    if (hit) { upd.run(hit.ext_id, o.id); n++; } }
  return n;
}
export function listAttribution(db, project, filter) {
  const where = { pending: 'o.attribution IS NULL', auto: "o.attribution='auto'", manual: "o.attribution='manual'" }[filter] ?? '1';
  return db.prepare(`SELECT o.id, o.external_id, o.created_at, o.utm_source, o.utm_campaign, o.attribution, o.attributed_ad, e.name ad_name, e.level,
      (SELECT SUM(CASE kind WHEN 'payment' THEN amount_cents ELSE -amount_cents END) FROM money_event WHERE order_id=o.id) net_cents
    FROM orders o LEFT JOIN ad_entity e ON e.project_id=o.project_id AND e.ext_id=o.attributed_ad WHERE o.project_id=? AND ${where} ORDER BY o.created_at DESC LIMIT 200`).all(project.id);
}
export function attributeManual(db, member, project, orderId, extId) {
  return tx(db, () => {
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND project_id=?').get(Number(orderId), project.id);
    const e = db.prepare('SELECT * FROM ad_entity WHERE ext_id=? AND project_id=?').get(String(extId), project.id);
    if (!o || !e) throw Object.assign(new Error('pedido ou anúncio não pertence ao projeto'), { status: 403 });
    db.prepare(`UPDATE orders SET attributed_ad=?, attribution='manual' WHERE id=?`).run(e.ext_id, o.id);
    db.prepare('INSERT INTO audit_log(workspace_id,member_id,action,entity,entity_id,detail,at) VALUES(?,?,?,?,?,?,?)').run(project.workspace_id, member.id, 'attribute', 'order', o.id, JSON.stringify({ from: o.attributed_ad, to: e.ext_id }), now());
    return { order_id: o.id, attributed_ad: e.ext_id, attribution: 'manual' };
  });
}
