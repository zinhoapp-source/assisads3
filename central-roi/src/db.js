import { DatabaseSync } from 'node:sqlite';
export function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS member(id INTEGER PRIMARY KEY, workspace_id INTEGER NOT NULL REFERENCES workspace, email TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('owner','admin','operator','viewer')), token TEXT UNIQUE NOT NULL);
  CREATE TABLE IF NOT EXISTS project(id INTEGER PRIMARY KEY, workspace_id INTEGER NOT NULL REFERENCES workspace, name TEXT NOT NULL, tz TEXT NOT NULL DEFAULT 'America/Sao_Paulo', tag TEXT);
  CREATE TABLE IF NOT EXISTS ad_insight(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project, day TEXT NOT NULL, source TEXT NOT NULL, captured_at TEXT NOT NULL,
    spend_cents INTEGER NOT NULL, impressions INTEGER, clicks INTEGER, visits INTEGER, checkouts INTEGER, purchases INTEGER);
  CREATE TABLE IF NOT EXISTS webhook_received(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, provider TEXT NOT NULL, event_key TEXT NOT NULL, payload TEXT NOT NULL, received_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 1, UNIQUE(project_id,provider,event_key));
  CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project, provider TEXT NOT NULL, external_id TEXT NOT NULL, status TEXT NOT NULL, status_at TEXT NOT NULL,
    method TEXT CHECK(method IN('pix','card','boleto')), utm_source TEXT, utm_campaign TEXT, utm_content TEXT, attributed_ad TEXT, attribution TEXT CHECK(attribution IN('auto','manual')), created_at TEXT NOT NULL, UNIQUE(project_id,provider,external_id));
  CREATE TABLE IF NOT EXISTS order_item(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders, sku TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'front', amount_cents INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS money_event(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders, kind TEXT NOT NULL CHECK(kind IN('payment','fee','refund')), amount_cents INTEGER NOT NULL, at TEXT NOT NULL, event_key TEXT NOT NULL, UNIQUE(order_id,kind,event_key));
  CREATE TABLE IF NOT EXISTS pix_manual(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project, amount_cents INTEGER NOT NULL, paid_at TEXT NOT NULL, payer TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','confirmed','rejected')), duplicate_of_order INTEGER, order_id INTEGER);
  CREATE TABLE IF NOT EXISTS spend_hourly(project_id INTEGER NOT NULL REFERENCES project, hour_at TEXT NOT NULL, source TEXT NOT NULL, spend_cents INTEGER NOT NULL, PRIMARY KEY(project_id,hour_at,source));
  CREATE TABLE IF NOT EXISTS ad_entity(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project, level TEXT NOT NULL CHECK(level IN('campaign','adset','ad')), ext_id TEXT NOT NULL, parent_ext_id TEXT, name TEXT NOT NULL, status TEXT, budget_cents INTEGER, budget_type TEXT, UNIQUE(project_id,level,ext_id));
  CREATE TABLE IF NOT EXISTS ad_entity_day(entity_id INTEGER NOT NULL REFERENCES ad_entity, day TEXT NOT NULL, source TEXT NOT NULL, spend_cents INTEGER NOT NULL DEFAULT 0, impressions INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0, purchases INTEGER DEFAULT 0, revenue_attr_cents INTEGER DEFAULT 0, v3s INTEGER DEFAULT 0, p25 INTEGER DEFAULT 0, p50 INTEGER DEFAULT 0, p75 INTEGER DEFAULT 0, p100 INTEGER DEFAULT 0, PRIMARY KEY(entity_id,day,source));
  CREATE TABLE IF NOT EXISTS cost(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('fixed_monthly','once','tax_pct')), amount_cents INTEGER, pct REAL, day TEXT);
  CREATE TABLE IF NOT EXISTS track_event(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project, session TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN('page_view','initiate_checkout','lead')), url TEXT NOT NULL, utm_source TEXT, utm_campaign TEXT, utm_content TEXT, at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS track_event_p ON track_event(project_id, at);
  CREATE TABLE IF NOT EXISTS ad_creative(project_id INTEGER NOT NULL REFERENCES project, ext_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'video', video_path TEXT, thumb_path TEXT, duration REAL,
    curve TEXT, transcript TEXT, frames TEXT, source TEXT, updated_at TEXT, PRIMARY KEY(project_id,ext_id));
  CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY, workspace_id INTEGER NOT NULL, member_id INTEGER, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER, detail TEXT, at TEXT NOT NULL);`);
  return db;
}
export const tx = (db, fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
