// Adaptador Meta (Marketing API). Pronto para o token: lê anúncios, miniatura, vídeo e curva por segundo.
// Contrato: GET /{ad_account}/ads?fields=id,name,creative{thumbnail_url,video_id}
//           GET /{ad_id}/insights?fields=video_play_curve_actions,...  (curva: % retido por segundo)
//           GET /{video_id}?fields=source,length
import { setCurve, ingestVideo } from './creative.js';
const API = 'https://graph.facebook.com/v21.0';
export class MetaClient {
  constructor(token, fetchImpl = globalThis.fetch) { if (!token) throw Object.assign(new Error('Meta: aguardando token (permissão ads_read)'), { status: 412 }); this.t = token; this.f = fetchImpl; }
  async get(path, params = {}, tries = 4) {
    const u = new URL(API + path); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    for (let i = 0; ; i++) {
      const r = await this.f(u, { headers: { authorization: `Bearer ${this.t}` } }), j = await r.json();
      if (r.ok) return j;
      const code = j?.error?.code; // 4/17/613 = limite de taxa → backoff
      if (i < tries - 1 && [4, 17, 32, 613].includes(code)) { await new Promise(s => setTimeout(s, 2 ** i * 500)); continue; }
      throw Object.assign(new Error(`Meta: ${j?.error?.message ?? r.status}`), { status: code === 190 ? 401 : 502 });
    }
  }
  async *paged(path, params) { let j = await this.get(path, { limit: 100, ...params }); for (;;) { yield* j.data ?? []; const n = j.paging?.cursors?.after; if (!j.paging?.next || !n) return; j = await this.get(path, { limit: 100, ...params, after: n }); } }
}
/** Sincroniza criativos de vídeo: curva por segundo e (opcional) baixa o vídeo para storyboard. */
export async function syncCreatives(db, project, client, accountId, { from, to, download = true } = {}) {
  let n = 0;
  for await (const ad of client.paged(`/act_${accountId}/ads`, { fields: 'id,name,creative{thumbnail_url,video_id}' })) {
    const e = db.prepare(`SELECT ext_id FROM ad_entity WHERE project_id=? AND level='ad' AND (ext_id LIKE ? OR name=?)`).get(project.id, `%${ad.id}`, ad.name);
    if (!e) continue;
    const ins = await client.get(`/${ad.id}/insights`, { fields: 'video_play_curve_actions', time_range: JSON.stringify({ since: from, until: to }) });
    const curve = ins.data?.[0]?.video_play_curve_actions?.[0]?.value;
    if (Array.isArray(curve)) setCurve(db, project, e.ext_id, curve.map(Number), 'meta');
    const vid = ad.creative?.video_id;
    if (download && vid) { const v = await client.get(`/${vid}`, { fields: 'source,length' });
      if (v.source) { const buf = Buffer.from(await (await client.f(v.source)).arrayBuffer()); ingestVideo(db, project, e.ext_id, buf, { source: 'meta' }); } }
    n++;
  }
  return { synced: n };
}
