import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';
import * as d from '../src/domain.js';

const setup = () => { const db = openDb(); seed(db); const owner = d.auth(db, 'tok-owner-1'); return { db, owner, p: d.projectFor(db, owner, 1, true) }; };
const sale = (o = {}) => ({ provider: 'wiven', event_key: 'evt-1', order_id: 'W1', status: 'paid', at: '2026-11-29T15:00:00Z', utm_source: 'meta', paid_cents: 8800, fee_cents: 880, items: [{ sku: 'curso', amount_cents: 6700 }, { sku: 'bump', kind: 'bump', amount_cents: 2100 }], ...o });

test('fixture Traço & Som: funil 33→17→4→1 e gasto da captura mais recente', () => {
  const { db, p } = setup(); const f = d.dashboard(db, p, '2026-11-29', '2026-11-29');
  assert.deepEqual([f.funnel.clicks, f.funnel.visits, f.funnel.checkouts, f.funnel.purchases], [33, 17, 4, 1]);
  assert.equal(f.funnel.connect_rate.toFixed(3), '0.515'); assert.equal(f.funnel.page_cvr.toFixed(3), '0.235'); assert.equal(f.funnel.checkout_cvr, 0.25);
  assert.equal(f.money.spend_cents, 6326);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ad_insight WHERE day=\'2026-11-29\'').get().n, 2); // both captures preserved
});
test('mesmo webhook 10x → um efeito financeiro', () => {
  const { db, p } = setup(); for (let i = 0; i < 10; i++) d.ingestSale(db, p, sale());
  const m = d.dashboard(db, p, '2026-11-29', '2026-11-29').money;
  assert.equal(m.gross_cents, 8800); assert.equal(m.net_cents, 7920); assert.equal(m.paid_orders, 1);
  assert.equal(db.prepare('SELECT attempts FROM webhook_received').get().attempts, 10);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_item').get().n, 2);
});
test('reembolso parcial + evento antigo entregue depois não regride status', () => {
  const { db, p } = setup();
  d.ingestSale(db, p, sale());
  d.ingestSale(db, p, sale({ event_key: 'evt-2', status: 'partially_refunded', at: '2026-11-29T18:00:00Z', paid_cents: 0, fee_cents: 0, refund_cents: 2100 }));
  d.ingestSale(db, p, sale({ event_key: 'evt-0', status: 'pending', at: '2026-11-29T14:00:00Z', paid_cents: 0, fee_cents: 0 }));
  assert.equal(db.prepare('SELECT status FROM orders').get().status, 'partially_refunded');
  assert.equal(d.dashboard(db, p, '2026-11-29', '2026-11-29').money.net_cents, 8800 - 880 - 2100);
});
test('Pix manual: duplicata sinalizada, revisão auditada, receita só após confirmação', () => {
  const { db, owner, p } = setup(); d.ingestSale(db, p, sale());
  const pix = d.addPix(db, owner, p, { amount_cents: 8800, paid_at: '2026-11-29T16:00:00Z' });
  assert.ok(pix.duplicate_of_order);
  const solo = d.addPix(db, owner, p, { amount_cents: 8800, paid_at: '2026-11-25T10:00:00Z' });
  assert.equal(solo.duplicate_of_order, null);
  assert.equal(d.dashboard(db, p, '0000', '9999').money.gross_cents, 8800);
  d.reviewPix(db, owner, p, solo.id, 'confirmed');
  assert.equal(d.dashboard(db, p, '0000', '9999').money.gross_cents, 17600);
  assert.throws(() => d.reviewPix(db, owner, p, solo.id, 'rejected'), /already reviewed/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE entity='pix_manual'").get().n, 3);
});
test('isolamento entre workspaces e papel leitura', () => {
  const { db } = setup(); const other = d.auth(db, 'tok-owner-2'), viewer = d.auth(db, 'tok-viewer-1');
  assert.throws(() => d.projectFor(db, other, 1), /not in workspace/);
  const p3 = d.projectFor(db, other, 3, true);
  assert.throws(() => d.reviewPix(db, other, p3, 1, 'confirmed'), /not in project/);
  assert.throws(() => d.projectFor(db, viewer, 1, true), /read-only/);
  assert.ok(d.projectFor(db, viewer, 1));
  assert.throws(() => d.auth(db, 'nope'), /unauthenticated/);
});
test('denominador zero vira null (—)', () => {
  const { db, p } = setup(); const f = d.dashboard(db, p, '2020-01-01', '2020-01-02');
  assert.equal(f.funnel.ctr, null); assert.equal(f.money.roas_cash, null); assert.equal(f.money.cpa_confirmed_cents, null);
});
test('abas: fluxo do dinheiro, bump, aprovação por forma e dia a dia', () => {
  const { db, p } = setup();
  d.ingestSale(db, p, sale({ method: 'card' }));
  d.ingestSale(db, p, sale({ event_key: 'e9', order_id: 'W9', method: 'boleto', status: 'pending', paid_cents: 0, fee_cents: 0, items: [] }));
  const x = d.details(db, p, '2026-11-29', '2026-11-29');
  assert.deepEqual(x.flow, { sold: 8800, fees: 880, net: 7920, traffic: 6326, profit: 1594 });
  assert.deepEqual(x.methods.card, { total: 1, paid: 1 }); assert.deepEqual(x.methods.boleto, { total: 1, paid: 0 });
  assert.equal(x.kinds.find(k => k.kind === 'bump').c, 2100);
  assert.equal(x.days[0].bumps, 1); assert.equal(x.days[0].profit_cents, 1594);
  assert.equal(x.heat[0].n, 1); assert.equal(x.recent.length, 2);
});
import { importMetaCsv, listEntities } from '../src/campaigns.js';
import { DEMO_CSV } from '../src/seed.js';
test('import CSV Meta: hierarquia, roll-up e reimportação idempotente', () => {
  const { db, p } = setup();
  assert.deepEqual(importMetaCsv(db, p, DEMO_CSV), { imported_rows: 3, level: 'ad' });
  importMetaCsv(db, p, DEMO_CSV);
  const c = listEntities(db, p, 'campaign', '2026-11-30', '2026-11-30');
  assert.equal(c.items.length, 2); assert.equal(c.total.spend, 6615); assert.equal(c.total.purchases, 1);
  assert.equal(c.items[0].spend, 4215); assert.equal(c.items[0].roas.toFixed(2), '1.59');
  assert.equal(listEntities(db, p, 'ad', '2026-11-30', '2026-11-30').items.length, 3);
  const other = d.projectFor(db, d.auth(db, 'tok-owner-2'), 3);
  assert.equal(listEntities(db, other, 'campaign', '0000', '9999').items.length, 0);
  assert.throws(() => importMetaCsv(db, p, 'a;b\n1;2'), /colunas obrigatórias/);
});
import * as st from '../src/settings.js';
test('tags, import de vendas por planilha e atribuição auto/manual auditada', () => {
  const { db, owner, p } = setup(); importMetaCsv(db, p, DEMO_CSV);
  const t = st.setTag(db, owner, p, 'ts'); assert.equal(t.tag, 'TS'); assert.equal(t.tagged.length, 2);
  const csv = 'pedido;data;valor;taxa;status;forma;produto;utm_campaign;utm_content\nA1;30/11/2026 18:10;67,00;6,00;Pago;Pix;Traço e som;[TS] Vendas;Vídeo gancho dor\nA2;30/11/2026 19:00;47,00;;Pendente;Boleto;Traço e som;;\nA3;xx;1;;;;;;';
  const pv = st.previewSalesCsv(csv); assert.equal(pv.ok, 2); assert.equal(pv.errors[0].error, 'data inválida');
  assert.deepEqual(st.importSalesCsv(db, owner, p, csv), { created: 2, duplicates: 0, errors: pv.errors });
  assert.equal(st.importSalesCsv(db, owner, p, csv).duplicates, 2);
  const auto = st.listAttribution(db, p, 'auto'); assert.equal(auto.length, 1); assert.equal(auto[0].ad_name, 'Vídeo gancho dor');
  const pend = st.listAttribution(db, p, 'pending'); assert.equal(pend.length, 1);
  st.attributeManual(db, owner, p, pend[0].id, '[TS] Remarketing 7d');
  assert.equal(st.listAttribution(db, p, 'manual').length, 1);
  const p3 = d.projectFor(db, d.auth(db, 'tok-owner-2'), 3, true);
  assert.throws(() => st.attributeManual(db, owner, p3, pend[0].id, '[TS] Remarketing 7d'), /não pertence/);
  assert.equal(d.details(db, p, '2026-11-30', '2026-11-30').money.net_cents, 6100);
});
import * as an from '../src/analytics.js';
import { creatives } from '../src/campaigns.js';
test('criativos, ofertas, páginas e financeiro', () => {
  const { db, owner, p } = setup(); importMetaCsv(db, p, DEMO_CSV);
  const cr = creatives(db, p, '2026-11-30', '2026-11-30');
  assert.equal(cr.items[0].name, 'Vídeo gancho dor'); assert.equal(cr.items[0].stage, 'campeao'); assert.equal(cr.items.find(i => i.name === 'Vídeo depoimento').stage, 'novo');
  assert.equal(cr.items[0].hook.toFixed(3), (310 / 980).toFixed(3)); assert.equal(cr.items[0].retention[3].toFixed(3), (40 / 310).toFixed(3));
  assert.equal(creatives(db, p, '2026-12-05', '2026-12-05').items.length, 0);
  d.ingestSale(db, p, sale());
  const of = an.offers(db, p, '2026-11-29', '2026-11-29');
  assert.equal(of.front_orders, 1); assert.equal(of.items.find(i => i.kind === 'bump').attach_rate, 1);
  an.collect(db, 1, { type: 'page_view', session: 'a', url: 'https://x.com/oferta/?utm_source=FB' });
  an.collect(db, 1, { type: 'page_view', session: 'a', url: 'https://x.com/oferta' });
  an.collect(db, 1, { type: 'initiate_checkout', session: 'a', url: 'https://x.com/oferta' });
  const pg = an.pages(db, p, '0000', '9999'); assert.deepEqual([pg.items[0].url, pg.items[0].visits, pg.items[0].checkouts, pg.items[0].low_sample], ['x.com/oferta', 1, 1, true]);
  assert.throws(() => an.collect(db, 1, { type: 'purchase', session: 'a', url: 'https://x.com' }), /evento inválido/);
  an.addCost(db, owner, p, { name: 'Ferramentas', kind: 'fixed_monthly', amount_cents: 3000 });
  an.addCost(db, owner, p, { name: 'Imposto', kind: 'tax_pct', pct: 10 });
  assert.throws(() => an.addCost(db, owner, p, { name: 'x', kind: 'tax_pct', pct: 0 }), /valor inválido/);
  const f = an.finance(db, p, '2026-11-29', '2026-11-29');
  assert.equal(f.fixed_cents, 100); assert.equal(f.taxes_cents, 880); assert.equal(f.result_cents, 7920 - 6326 - 100 - 880);
  assert.equal(f.breakeven_revenue_cents, Math.round((6326 + 100) / 0.9));
  const p3 = d.projectFor(db, d.auth(db, 'tok-owner-2'), 3, true);
  assert.throws(() => an.deleteCost(db, owner, p3, f.costs[0].id), /não encontrado/);
});
import * as cv from '../src/creative.js';
import { MetaClient, syncCreatives } from '../src/meta.js';
import { readFileSync } from 'node:fs';
const AD = '[TS] Vendas Traço e Som – CBO›Aberto 25-45›Vídeo gancho dor';
test('painel do criativo: vídeo→storyboard, curva, transcrição, quedas, copy, padrões', () => {
  const { db, p } = setup(); importMetaCsv(db, p, DEMO_CSV);
  const r = cv.ingestVideo(db, p, AD, readFileSync(new URL('../fixtures/demo.mp4', import.meta.url)));
  assert.ok(r.duration > 23 && r.duration < 25); assert.equal(r.frames, 12);
  assert.throws(() => cv.ingestVideo(db, p, AD, Buffer.from('não é vídeo')), /vídeo válido/);
  cv.setCurve(db, p, AD, [100, 40, 35, 34, 20, 19]);
  cv.setTranscript(db, p, AD, [{ t: 0, end: 1, text: 'Gancho' }, { t: 1, end: 4, text: 'Meio' }, { t: 4, end: 6, text: 'Clique no link' }]);
  const det = cv.creativeDetail(db, p, AD, '2026-11-30', '2026-11-30');
  assert.equal(det.frames.length, 12); assert.equal(det.hook.toFixed(3), (310 / 980).toFixed(3));
  assert.deepEqual(det.drops.map(d => [d.t, d.drop, d.text]), [[1, 60, 'Meio'], [4, 14, 'Clique no link'], [2, 5, 'Meio']]);
  assert.equal(cv.copy(db, p, '2026-11-30', '2026-11-30')[0].ctas[0].text, 'Clique no link');
  assert.equal(cv.patterns(db, p, '2026-11-30', '2026-11-30').enough, false);
  assert.equal(cv.retention(db, p, '2026-11-30', '2026-11-30').remix, null);
  const p3 = d.projectFor(db, d.auth(db, 'tok-owner-2'), 3, true);
  assert.throws(() => cv.setCurve(db, p3, AD, [1]), /não pertence/);
});
test('adaptador Meta: sem token bloqueia; paginação, backoff e curva por segundo', async () => {
  assert.throws(() => new MetaClient(''), /aguardando token/);
  const { db, p } = setup(); importMetaCsv(db, p, DEMO_CSV);
  let calls = 0; const fake = async u => { calls++; const s = String(u);
    const ok = j => ({ ok: true, json: async () => j });
    if (s.includes('/ads') && !s.includes('after=')) return calls === 1 ? { ok: false, status: 400, json: async () => ({ error: { code: 17, message: 'limite' } }) } : ok({ data: [{ id: '111', name: 'Vídeo gancho dor', creative: {} }], paging: { next: 'x', cursors: { after: 'c2' } } });
    if (s.includes('/ads')) return ok({ data: [{ id: '222', name: 'Vídeo depoimento', creative: {} }] });
    if (s.includes('/insights')) return ok({ data: [{ video_play_curve_actions: [{ value: [100, 50, 30] }] }] });
    throw new Error('url inesperada ' + s); };
  const r = await syncCreatives(db, p, new MetaClient('tok', fake), '123', { from: '2026-11-30', to: '2026-11-30' });
  assert.equal(r.synced, 2);
  assert.deepEqual(cv.creativeDetail(db, p, AD, '2026-11-30', '2026-11-30').curve, [100, 50, 30]);
});
