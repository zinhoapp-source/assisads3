// Painel do criativo: vídeo, curva por segundo, transcrição, storyboard, Retenção/Copy/Padrões.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
export const MEDIA = new URL('../media/', import.meta.url).pathname;
const err = (m, s = 400) => Object.assign(new Error(m), { status: s });
const J = v => (v ? JSON.parse(v) : null);

/** Salva vídeo, mede duração, extrai 1 quadro a cada `step` s (storyboard) e capa. */
export function ingestVideo(db, project, extId, buf, { step = 2, source = 'upload' } = {}) {
  const ad = db.prepare(`SELECT ext_id FROM ad_entity WHERE project_id=? AND level='ad' AND ext_id=?`).get(project.id, extId);
  if (!ad) throw err('anúncio não pertence ao projeto', 403);
  if (!buf?.length || buf.length > 200e6) throw err('vídeo vazio ou maior que 200 MB');
  const key = Buffer.from(`${project.id}|${extId}`).toString('base64url').slice(0, 60), dir = join(MEDIA, key);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const video = join(dir, 'video.mp4'); writeFileSync(video, buf);
  let duration;
  try { duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]).toString().trim()); }
  catch { rmSync(dir, { recursive: true, force: true }); throw err('arquivo não é um vídeo válido'); }
  execFileSync('ffmpeg', ['-v', 'error', '-i', video, '-vf', `fps=1/${step},scale=180:-2`, '-q:v', '5', join(dir, 'f%03d.jpg')]);
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', video, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', join(dir, 'thumb.jpg')]);
  const frames = readdirSync(dir).filter(f => /^f\d+\.jpg$/.test(f)).sort().map((f, i) => ({ t: i * step, src: `/media/${key}/${f}` }));
  db.prepare(`INSERT INTO ad_creative(project_id,ext_id,video_path,thumb_path,duration,frames,source,updated_at) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET video_path=excluded.video_path,thumb_path=excluded.thumb_path,duration=excluded.duration,frames=excluded.frames,source=excluded.source,updated_at=excluded.updated_at`)
    .run(project.id, extId, `/media/${key}/video.mp4`, `/media/${key}/thumb.jpg`, duration, JSON.stringify(frames), source, new Date().toISOString());
  return { duration, frames: frames.length };
}
/** Curva (% retido por segundo, 0–100) e transcrição [{t,end,text}] — vêm da Meta/serviço de transcrição ou manual. */
export function setCurve(db, project, extId, curve, source) {
  if (!Array.isArray(curve) || curve.some(v => typeof v !== 'number')) throw err('curva inválida');
  upsert(db, project, extId, { curve: JSON.stringify(curve), source });
}
export function setTranscript(db, project, extId, segs) {
  if (!Array.isArray(segs) || segs.some(s => typeof s.t !== 'number' || !s.text)) throw err('transcrição inválida');
  upsert(db, project, extId, { transcript: JSON.stringify(segs.map(s => ({ t: s.t, end: s.end ?? s.t + 3, text: String(s.text).slice(0, 500) }))) });
}
function upsert(db, project, extId, f) {
  if (!db.prepare(`SELECT 1 FROM ad_entity WHERE project_id=? AND level='ad' AND ext_id=?`).get(project.id, extId)) throw err('anúncio não pertence ao projeto', 403);
  db.prepare(`INSERT OR IGNORE INTO ad_creative(project_id,ext_id) VALUES(?,?)`).run(project.id, extId);
  for (const [k, v] of Object.entries(f)) if (v !== undefined) db.prepare(`UPDATE ad_creative SET ${k}=?, updated_at=? WHERE project_id=? AND ext_id=?`).run(v, new Date().toISOString(), project.id, extId);
}

// Métricas no padrão Gancho (param 3s ÷ impressões) · Corpo (chegam na metade) · CTA (chegam no fim; % clicam) · Compra (vendas ÷ impressões)
const at = (curve, frac) => (curve?.length ? curve[Math.min(curve.length - 1, Math.round((curve.length - 1) * frac))] / 100 : null);
function metrics(r, cr) {
  const curve = J(cr?.curve), hook = r.impressions ? r.v3s / r.impressions : null;
  const body = curve ? at(curve, 0.5) : r.v3s ? r.p50 / r.v3s : null, end = curve ? at(curve, 1) : r.v3s ? r.p100 / r.v3s : null;
  return { hook, hook_people: r.v3s, body_start: curve ? at(curve, 0.1) : r.v3s ? r.p25 / r.v3s : null, body, cta: end, click: r.impressions ? r.clicks / r.impressions : null,
    buy: r.impressions ? r.purchases / r.impressions : null };
}
/** Maiores quedas da curva (pontos percentuais por segundo), com a frase falada naquele momento. */
export function drops(curve, transcript, n = 3) {
  if (!curve?.length) return [];
  return curve.slice(1).map((v, i) => ({ t: i + 1, drop: curve[i] - v })).filter(d => d.drop > 0).sort((a, b) => b.drop - a.drop).slice(0, n)
    .map(d => ({ ...d, text: transcript?.find(s => d.t >= s.t && d.t < s.end)?.text ?? null }));
}
export function retention(db, project, from, to) {
  const rows = db.prepare(`SELECT e.ext_id, e.name, SUM(d.spend_cents) spend, SUM(d.impressions) impressions, SUM(d.clicks) clicks, SUM(d.purchases) purchases,
      SUM(d.revenue_attr_cents) revenue, SUM(d.v3s) v3s, SUM(d.p25) p25, SUM(d.p50) p50, SUM(d.p75) p75, SUM(d.p100) p100
    FROM ad_entity e JOIN ad_entity_day d ON d.entity_id=e.id AND d.day BETWEEN ? AND ? WHERE e.project_id=? AND e.level='ad' GROUP BY e.id ORDER BY impressions DESC`).all(from, to, project.id);
  const crs = Object.fromEntries(db.prepare('SELECT * FROM ad_creative WHERE project_id=?').all(project.id).map(c => [c.ext_id, c]));
  const items = rows.map(r => { const c = crs[r.ext_id]; return { ...r, ...metrics(r, c), thumb: c?.thumb_path ?? null, duration: c?.duration ?? null, has_curve: !!c?.curve, has_transcript: !!c?.transcript }; });
  // curva média (para comparação) — média simples das curvas normalizadas em 0..1 do tempo, 50 pontos
  const curves = Object.values(crs).map(c => J(c.curve)).filter(Boolean);
  const avg = curves.length ? Array.from({ length: 50 }, (_, i) => curves.reduce((a, c) => a + c[Math.round((c.length - 1) * i / 49)], 0) / curves.length) : null;
  // Remontagens: precisa de ≥2 vídeos transcritos com ≥1000 impressões
  const elig = items.filter(i => i.has_transcript && i.impressions >= 1000);
  const remix = elig.length >= 2 ? elig.slice(0, 2).map(i => ({ ext_id: i.ext_id, name: i.name })) : null;
  return { items, avg_curve: avg, remix, remix_status: { transcribed: items.filter(i => i.has_transcript).length, eligible: elig.length, needed: 2, min_impressions: 1000 } };
}
export function creativeDetail(db, project, extId, from, to) {
  const ret = retention(db, project, from, to), it = ret.items.find(i => i.ext_id === extId);
  if (!it) throw err('anúncio não encontrado no período', 404);
  const c = db.prepare('SELECT * FROM ad_creative WHERE project_id=? AND ext_id=?').get(project.id, extId);
  const curve = J(c?.curve), transcript = J(c?.transcript);
  return { ...it, video: c?.video_path ?? null, frames: J(c?.frames) ?? [], curve, avg_curve: ret.avg_curve, transcript, drops: drops(curve, transcript),
    profit: it.revenue - it.spend, roas: it.spend ? it.revenue / it.spend : null, source: c?.source ?? null };
}
/** Copy: ganchos (frase dos 3 primeiros s), chamadas (frases com verbo de ação) e frases onde a curva cai. */
export function copy(db, project, from, to) {
  return retention(db, project, from, to).items.filter(i => i.has_transcript).map(i => {
    const c = db.prepare('SELECT curve, transcript FROM ad_creative WHERE project_id=? AND ext_id=?').get(project.id, i.ext_id), tr = J(c.transcript), cv = J(c.curve);
    return { ext_id: i.ext_id, name: i.name, hook: i.hook, hook_text: tr.find(s => s.t < 3)?.text ?? null,
      ctas: tr.filter(s => /\b(clique|clica|toque|garanta|compre|acesse|link|arrasta|saiba mais|inscreva)/i.test(s.text)), drops: drops(cv, tr) };
  });
}
/** Padrões: frases nos pontos de maior queda vs trechos que seguram (queda < 1 p.p./s) em todos os vídeos. */
export function patterns(db, project, from, to) {
  const cp = copy(db, project, from, to);
  if (cp.length < 2) return { enough: false, transcribed: cp.length, needed: 2, hold: [], drop: [] };
  const hold = [], drop = [];
  for (const v of cp) {
    const c = db.prepare('SELECT curve, transcript FROM ad_creative WHERE project_id=? AND ext_id=?').get(project.id, v.ext_id), cv = J(c.curve), tr = J(c.transcript);
    for (const s of tr) { const a = cv[Math.min(cv.length - 1, Math.floor(s.t))], b = cv[Math.min(cv.length - 1, Math.floor(s.end))], rate = (a - b) / Math.max(1, s.end - s.t);
      (rate < 1 ? hold : drop).push({ ad: v.name, t: s.t, text: s.text, loss_per_s: +rate.toFixed(2) }); }
  }
  return { enough: true, transcribed: cp.length, hold: hold.sort((a, b) => a.loss_per_s - b.loss_per_s).slice(0, 8), drop: drop.sort((a, b) => b.loss_per_s - a.loss_per_s).slice(0, 8) };
}
