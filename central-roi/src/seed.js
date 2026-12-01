// Sanitized fixtures: two isolated workspaces + Traço & Som Analytics capture (two spend captures preserved).
export function seed(db) {
  db.exec(`INSERT INTO workspace(id,name) VALUES(1,'Piloto'),(2,'Outro Cliente');
  INSERT INTO member(workspace_id,email,role,token) VALUES(1,'owner@piloto.test','owner','tok-owner-1'),(1,'viewer@piloto.test','viewer','tok-viewer-1'),(2,'owner@outro.test','owner','tok-owner-2');
  INSERT INTO project(id,workspace_id,name) VALUES(1,1,'Traço & Som'),(2,1,'FotoPrática'),(3,2,'Projeto Externo');
  INSERT INTO ad_insight(project_id,day,source,captured_at,spend_cents,impressions,clicks,visits,checkouts,purchases) VALUES
   (1,'2026-11-29','meta_csv_export','2026-11-29T20:00:00Z',6309,1975,33,17,4,1),
   (1,'2026-11-29','analytics_screen','2026-11-30T12:00:00Z',6326,1975,33,17,4,1),
   (1,'2026-11-28','meta_csv_export','2026-11-29T03:00:00Z',5578,1700,28,15,3,1),
   (1,'2026-11-28','x','x',0,0,0,0,0,0);`);
  db.exec(`DELETE FROM ad_insight WHERE source='x'`);
}
import { importMetaCsv } from './campaigns.js';
import { ingestVideo, setCurve, setTranscript } from './creative.js';
import { readFileSync } from 'node:fs';
const A1 = '[TS] Vendas Traço e Som – CBO›Aberto 25-45›Vídeo gancho dor', A2 = '[TS] Remarketing 7d›Visitantes 7d›Vídeo depoimento';
export const DEMO_CURVE = (k, n = 24) => Array.from({ length: n + 1 }, (_, i) => Math.round(100 * Math.exp(-i / k) * (i > 12 && i < 15 ? 0.85 : 1) + (i ? 4 : 0)));
export const DEMO_CSV = `Início dos relatórios;Nome da campanha;Nome do conjunto de anúncios;Nome do anúncio;Valor usado (BRL);Impressões;Cliques no link;Compras;Valor de conversão da compra;Reproduções de vídeo de 3 segundos;Reproduções do vídeo até 25%;Reproduções do vídeo até 50%;Reproduções do vídeo até 75%;Reproduções do vídeo até 100%
2026-11-30;[TS] Vendas Traço e Som – CBO;Aberto 25-45;Vídeo gancho dor;30,10;980;17;1;67,00;310;180;110;70;40
2026-11-30;[TS] Vendas Traço e Som – CBO;Aberto 25-45;Carrossel antes-depois;12,05;420;6;0;0;0;0;0;0;0
2026-11-30;[TS] Remarketing 7d;Visitantes 7d;Vídeo depoimento;24,00;700;12;0;0;150;70;35;20;9`;
export function seedDemo(db) {
  importMetaCsv(db, { id: 1 }, DEMO_CSV, 'demo');
  db.exec(`INSERT INTO cost(project_id,name,kind,amount_cents,pct) VALUES(1,'Ferramentas (hospedagem, e-mail)','fixed_monthly',15000,NULL),(1,'Simples Nacional','tax_pct',NULL,6);`);
  const ev = db.prepare(`INSERT INTO track_event(project_id,session,type,url,utm_source,at) VALUES(1,?,?,?,'FB',?)`);
  for (let i = 0; i < 18; i++) ev.run('s' + i, 'page_view', i < 14 ? 'tracoesom.com.br/oferta' : 'tracoesom.com.br/vsl', '2026-11-30T' + String(12 + (i % 10)).padStart(2, '0') + ':00:00Z');
  for (let i = 0; i < 4; i++) ev.run('s' + i, 'initiate_checkout', 'tracoesom.com.br/oferta', '2026-11-30T20:00:00Z');
  try { const buf = readFileSync(new URL('../fixtures/demo.mp4', import.meta.url)); ingestVideo(db, { id: 1 }, A1, buf, { source: 'demo' }); ingestVideo(db, { id: 1 }, A2, buf, { source: 'demo' }); } catch (e) { console.warn('demo video:', e.message); }
  setCurve(db, { id: 1 }, A1, DEMO_CURVE(5), 'demo'); setCurve(db, { id: 1 }, A2, DEMO_CURVE(3), 'demo');
  setTranscript(db, { id: 1 }, A1, [{ t: 0, end: 3, text: 'Você desenha há anos e ainda trava no sombreado?' }, { t: 3, end: 9, text: 'Eu também travava, até descobrir três exercícios simples.' },
    { t: 9, end: 13, text: 'No Traço e Som você aprende do zero, no seu ritmo.' }, { t: 13, end: 18, text: 'São mais de quarenta aulas e acesso vitalício.' }, { t: 18, end: 24, text: 'Clique no link e garanta sua vaga hoje.' }]);
  setTranscript(db, { id: 1 }, A2, [{ t: 0, end: 4, text: 'Olha o que a Ana conseguiu em trinta dias.' }, { t: 4, end: 12, text: 'Ela começou sem saber segurar o lápis direito.' },
    { t: 12, end: 18, text: 'Hoje vende retratos por encomenda.' }, { t: 18, end: 24, text: 'Toque em saiba mais e comece também.' }]);
  db.exec(`UPDATE ad_entity SET status='active', budget_cents=3500, budget_type='CBO' WHERE level='campaign'`);
  db.exec(`INSERT INTO ad_insight(project_id,day,source,captured_at,spend_cents,impressions,clicks,visits,checkouts,purchases) VALUES(1,'2026-11-30','demo_ontem','2026-12-01T03:30:00Z',6615,2100,35,18,4,1)`);
  // demo "Ontem" (30/11, BRT): gasto distribuído por hora, 1 venda às 18h sem UTM (produto sem funil)
  const w = [0,0,1,1,1,2,3,4,5,6,6,6,7,6,6,5,5,4,4,3,3,4,4,3]; const tot = w.reduce((a, b) => a + b);
  let acc = 0; const ins = db.prepare("INSERT INTO spend_hourly(project_id,hour_at,source,spend_cents) VALUES(1,?,'demo',?)");
  w.forEach((x, h) => { const c = h === 23 ? 6615 - acc : Math.round(6615 * x / tot); acc += c; ins.run(new Date(Date.UTC(2026, 10, 30, h + 3)).toISOString(), c); });
  db.exec(`INSERT INTO orders(id,project_id,provider,external_id,status,status_at,method,created_at) VALUES(900,1,'wiven','demo-1','paid','2026-11-30T21:10:00Z','pix','2026-11-30T21:10:00Z');
  INSERT INTO order_item(order_id,sku,amount_cents) VALUES(900,'Traço e som',6700);
  INSERT INTO money_event(order_id,kind,amount_cents,at,event_key) VALUES(900,'payment',6700,'2026-11-30T21:10:00Z','demo-1'),(900,'fee',600,'2026-11-30T21:10:00Z','demo-1');`);
}
