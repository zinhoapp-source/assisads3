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
