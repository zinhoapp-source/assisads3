import { tx } from './db.js';
// Campanhas/Conjuntos/Anúncios. Métricas "da mídia" = atribuídas pela plataforma (separadas do caixa conciliado do Dashboard).
export function listEntities(db, project, level, from, to) {
  const rows = db.prepare(`SELECT e.id, e.ext_id, e.parent_ext_id, e.name, e.status, e.budget_cents, e.budget_type,
      COALESCE(SUM(d.spend_cents),0) spend, COALESCE(SUM(d.impressions),0) impressions, COALESCE(SUM(d.clicks),0) clicks,
      COALESCE(SUM(d.purchases),0) purchases, COALESCE(SUM(d.revenue_attr_cents),0) revenue
    FROM ad_entity e LEFT JOIN ad_entity_day d ON d.entity_id=e.id AND d.day BETWEEN ? AND ?
    WHERE e.project_id=? AND e.level=? GROUP BY e.id ORDER BY spend DESC, e.name`).all(from, to, project.id, level);
  const calc = r => ({ ...r, profit: r.revenue - r.spend, roas: r.spend ? r.revenue / r.spend : null, cpa: r.purchases ? Math.round(r.spend / r.purchases) : null,
    ctr: r.impressions ? r.clicks / r.impressions : null, cpc: r.clicks ? Math.round(r.spend / r.clicks) : null });
  const items = rows.map(calc);
  const total = calc(items.reduce((a, r) => ({ spend: a.spend + r.spend, impressions: a.impressions + r.impressions, clicks: a.clicks + r.clicks, purchases: a.purchases + r.purchases, revenue: a.revenue + r.revenue }),
    { spend: 0, impressions: 0, clicks: 0, purchases: 0, revenue: 0 }));
  return { level, items, total, source: 'meta (atribuído pela plataforma)' };
}
// CSV exportado do Gerenciador de Anúncios (PT-BR ou EN). Uma linha por dia × nível.
const COLS = { day: ['início dos relatórios', 'dia', 'reporting starts', 'day'], campaign: ['nome da campanha', 'campaign name'], adset: ['nome do conjunto de anúncios', 'ad set name'],
  ad: ['nome do anúncio', 'ad name'], spend: ['valor usado (brl)', 'amount spent (brl)', 'valor usado'], impressions: ['impressões', 'impressions'],
  clicks: ['cliques no link', 'link clicks'], purchases: ['compras', 'purchases', 'resultados'], revenue: ['valor de conversão da compra', 'purchase conversion value'],
  status: ['veiculação da campanha', 'campaign delivery', 'veiculação'],
  v3s: ['reproduções de vídeo de 3 segundos', '3-second video plays'], p25: ['reproduções do vídeo até 25%', 'video plays at 25%'], p50: ['reproduções do vídeo até 50%', 'video plays at 50%'],
  p75: ['reproduções do vídeo até 75%', 'video plays at 75%'], p100: ['reproduções do vídeo até 100%', 'video plays at 100%'] };
const num = v => { if (v == null || v === '') return 0; v = String(v).trim(); if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.'); return Number(v.replace(/[^\d.-]/g, '')) || 0; };
function parseCsv(text) {
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c; }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
export function importMetaCsv(db, project, text, source = 'meta_csv') {
  const [head, ...data] = parseCsv(text.replace(/^﻿/, ''));
  const h = head.map(x => x.trim().toLowerCase()), idx = k => h.findIndex(x => COLS[k].includes(x));
  const I = Object.fromEntries(Object.keys(COLS).map(k => [k, idx(k)]));
  if (I.campaign < 0 || I.spend < 0 || I.day < 0) throw Object.assign(new Error('CSV sem colunas obrigatórias: dia, nome da campanha e valor usado'), { status: 400 });
  const level = I.ad >= 0 ? 'ad' : I.adset >= 0 ? 'adset' : 'campaign';
  return tx(db, () => {
    const up = db.prepare(`INSERT INTO ad_entity(project_id,level,ext_id,parent_ext_id,name,status) VALUES(?,?,?,?,?,?)
      ON CONFLICT(project_id,level,ext_id) DO UPDATE SET status=COALESCE(excluded.status,status) RETURNING id`);
    const day = db.prepare(`INSERT INTO ad_entity_day(entity_id,day,source,spend_cents,impressions,clicks,purchases,revenue_attr_cents,v3s,p25,p50,p75,p100) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT DO UPDATE SET spend_cents=excluded.spend_cents,impressions=excluded.impressions,clicks=excluded.clicks,purchases=excluded.purchases,revenue_attr_cents=excluded.revenue_attr_cents,v3s=excluded.v3s,p25=excluded.p25,p50=excluded.p50,p75=excluded.p75,p100=excluded.p100`);
    let n = 0;
    for (const r of data) {
      const g = k => (I[k] >= 0 ? r[I[k]]?.trim() : null), d = g('day'); if (!d || !/^\d{4}-\d{2}-\d{2}/.test(d)) continue;
      const camp = g('campaign'), set = g('adset'), ad = g('ad');
      // ensure hierarchy rows exist; métricas ficam só no nível mais baixo do arquivo
      up.get(project.id, 'campaign', camp, null, camp, level === 'campaign' ? g('status') : null);
      if (set) up.get(project.id, 'adset', `${camp}›${set}`, camp, set, null);
      const leaf = level === 'ad' ? up.get(project.id, 'ad', `${camp}›${set}›${ad}`, `${camp}›${set}`, ad, null) : level === 'adset' ? up.get(project.id, 'adset', `${camp}›${set}`, camp, set, null) : up.get(project.id, 'campaign', camp, null, camp, null);
      day.run(leaf.id, d.slice(0, 10), source, Math.round(num(g('spend')) * 100), num(g('impressions')), num(g('clicks')), num(g('purchases')), Math.round(num(g('revenue')) * 100), num(g('v3s')), num(g('p25')), num(g('p50')), num(g('p75')), num(g('p100')));
      n++;
    }
    // roll-up para níveis acima, recomputado do zero (idempotente)
    for (const [lv, parentLv] of [['ad', 'adset'], ['adset', 'campaign']]) {
      if ((lv === 'ad' && level !== 'ad') || (lv === 'adset' && level === 'campaign')) continue;
      db.prepare(`DELETE FROM ad_entity_day WHERE source=? AND entity_id IN (SELECT id FROM ad_entity WHERE project_id=? AND level=?)`).run(source, project.id, parentLv);
      db.prepare(`INSERT INTO ad_entity_day(entity_id,day,source,spend_cents,impressions,clicks,purchases,revenue_attr_cents)
        SELECT p.id, d.day, d.source, SUM(d.spend_cents), SUM(d.impressions), SUM(d.clicks), SUM(d.purchases), SUM(d.revenue_attr_cents)
        FROM ad_entity c JOIN ad_entity_day d ON d.entity_id=c.id AND d.source=? JOIN ad_entity p ON p.project_id=c.project_id AND p.level=? AND p.ext_id=c.parent_ext_id
        WHERE c.project_id=? AND c.level=? GROUP BY p.id, d.day`).run(source, parentLv, project.id, lv);
    }
    return { imported_rows: n, level };
  });
}

// Criativos: ranking por anúncio, gancho (3s ÷ impressões), retenção 25–100% (÷ 3s) e estágio
export function creatives(db, project, from, to, minRoas = 1.5, minSales = 1) {
  const rows = db.prepare(`SELECT e.ext_id, e.name, MIN(d.day) first_day, SUM(d.spend_cents) spend, SUM(d.impressions) impressions, SUM(d.clicks) clicks, SUM(d.purchases) purchases,
      SUM(d.revenue_attr_cents) revenue, SUM(d.v3s) v3s, SUM(d.p25) p25, SUM(d.p50) p50, SUM(d.p75) p75, SUM(d.p100) p100,
      (SELECT MIN(day) FROM ad_entity_day x WHERE x.entity_id=e.id) launched
    FROM ad_entity e JOIN ad_entity_day d ON d.entity_id=e.id AND d.day BETWEEN ? AND ? WHERE e.project_id=? AND e.level='ad' GROUP BY e.id`).all(from, to, project.id);
  const r = (a, b) => (b ? a / b : null);
  const items = rows.map(x => { const roas = r(x.revenue, x.spend);
    const stage = x.purchases >= minSales && roas >= minRoas ? 'campeao' : (Date.parse(to) - Date.parse(x.launched)) / 864e5 < 3 ? 'novo' : x.spend > 0 && !x.purchases ? 'sem_venda' : 'teste';
    return { ...x, roas, ctr: r(x.clicks, x.impressions), cpa: x.purchases ? Math.round(x.spend / x.purchases) : null, hook: r(x.v3s, x.impressions),
      retention: x.v3s ? [x.p25, x.p50, x.p75, x.p100].map(v => v / x.v3s) : null, stage }; })
    .sort((a, b) => (b.roas ?? -1) - (a.roas ?? -1) || b.spend - a.spend);
  return { criteria: { min_roas: minRoas, min_sales: minSales }, items };
}
