// Sanitized fixtures: two isolated workspaces + Traço & Som Analytics capture (two spend captures preserved).
export function seed(db) {
  db.exec(`INSERT INTO workspace(id,name) VALUES(1,'Piloto'),(2,'Outro Cliente');
  INSERT INTO member(workspace_id,email,role,token) VALUES(1,'owner@piloto.test','owner','tok-owner-1'),(1,'viewer@piloto.test','viewer','tok-viewer-1'),(2,'owner@outro.test','owner','tok-owner-2');
  INSERT INTO project(id,workspace_id,name) VALUES(1,1,'Traço & Som'),(2,1,'FotoPrática'),(3,2,'Projeto Externo');
  INSERT INTO ad_insight(project_id,day,source,captured_at,spend_cents,impressions,clicks,visits,checkouts,purchases) VALUES
   (1,'2026-11-29','meta_csv_export','2026-11-29T20:00:00Z',6309,1975,33,17,4,1),
   (1,'2026-11-29','analytics_screen','2026-11-30T12:00:00Z',6326,1975,33,17,4,1);`);
}
