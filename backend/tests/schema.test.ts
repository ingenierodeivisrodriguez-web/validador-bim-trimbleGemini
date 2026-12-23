import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const schema = readFileSync(join(__dirname, "../../database/schema.sql"), "utf8");

const TABLES = [
  "ai_folder_rules", "audit_logs", "authorized_projects", "checklist_items", "company_licenses",
  "license_requests", "milestones", "model_changes", "notification_logs", "notification_rules",
  "oauth_tokens", "project_disciplines", "project_user_roles", "report_snapshot_disciplines",
  "report_snapshots", "validation_alerts",
];

test("el esquema crea las 16 tablas, con RLS, y se puede ejecutar dos veces", async () => {
  const db = new PGlite();
  await db.exec(schema);
  await db.exec(schema);
  const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>(
    `SELECT relname, relrowsecurity FROM pg_class
     WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY relname`
  );
  assert.deepEqual(rows.map((r) => r.relname), TABLES);
  assert.ok(rows.every((r) => r.relrowsecurity));
  await db.close();
});

test("actualiza una base de la versión anterior sin perder sus datos", async () => {
  const db = new PGlite();
  // Tablas de la versión anterior que cambian en esta fase
  await db.exec(`
    CREATE TABLE project_user_roles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), trimble_project_id TEXT NOT NULL,
      user_email TEXT NOT NULL, role_code TEXT NOT NULL, assigned_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (trimble_project_id, user_email));
    CREATE TABLE checklist_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), trimble_project_id TEXT NOT NULL,
      discipline TEXT NOT NULL CHECK (discipline IN ('ARQUITECTURA', 'ESTRUCTURA', 'MEP', 'GENERAL')),
      title TEXT NOT NULL, description TEXT, source_type TEXT NOT NULL, status TEXT NOT NULL,
      weight INT NOT NULL DEFAULT 1, evidence_pdf_name TEXT, evidence_pdf_page INT,
      linked_element_id TEXT, linked_todo_id TEXT, updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE TABLE model_changes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), trimble_project_id TEXT NOT NULL,
      model_name TEXT NOT NULL, from_version TEXT NOT NULL, to_version TEXT NOT NULL,
      element_id TEXT NOT NULL, element_name TEXT NOT NULL, category TEXT, change_type TEXT NOT NULL,
      detail_summary TEXT NOT NULL, previous_value TEXT, new_value TEXT,
      revalidated BOOLEAN NOT NULL DEFAULT FALSE, revalidated_by TEXT, revalidated_at TIMESTAMPTZ);
    CREATE TABLE audit_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), trimble_project_id TEXT NOT NULL,
      user_email TEXT NOT NULL, action TEXT NOT NULL, payload JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    INSERT INTO checklist_items (trimble_project_id, discipline, title, source_type, status)
      VALUES ('p1', 'MEP', 'Ductos', 'CLASH', 'OBSERVACION');
    INSERT INTO project_user_roles (trimble_project_id, user_email, role_code, assigned_by)
      VALUES ('p1', 'm@x.co', 'DISENADOR_MEP', 's');
  `);
  await db.exec(schema);

  const roles = await db.query(`SELECT role_code, allowed_disciplines FROM project_user_roles`);
  assert.deepEqual(roles.rows, [{ role_code: "DISENADOR", allowed_disciplines: ["MEP"] }]);
  const items = await db.query(`SELECT discipline, title, validation_scope FROM checklist_items`);
  assert.deepEqual(items.rows, [{ discipline: "MEP", title: "Ductos", validation_scope: null }]);

  await db.exec(`
    INSERT INTO project_disciplines (trimble_project_id, code, name) VALUES ('p1', 'GEOTECNIA', 'Geotecnia');
    INSERT INTO checklist_items (trimble_project_id, discipline, title, source_type, status)
      VALUES ('p1', 'GEOTECNIA', 'Estudio de suelos', 'MANUAL', 'PENDIENTE');
    INSERT INTO audit_logs (user_email, action) VALUES ('a@b.co', 'LICENCIA');
    SELECT is_active, allowed_disciplines FROM project_user_roles;
    SELECT properties, created_at FROM model_changes;
  `);
  await assert.rejects(
    db.exec(`INSERT INTO checklist_items (trimble_project_id, discipline, title, source_type, status)
             VALUES ('p1', 'NO_EXISTE', 'x', 'MANUAL', 'PENDIENTE')`),
    /checklist_items_discipline_fk/
  );
  await db.close();
});

test("cupos por plan y brecha D - M calculada", async () => {
  const db = new PGlite();
  await db.exec(schema);
  const license = (plan: string, max: number) =>
    db.query(
      `INSERT INTO company_licenses (company_name, contact_email, plan_code, max_projects, expires_at)
       VALUES ('X', 'x@x.co', $1, $2, NOW() + INTERVAL '1 year')`,
      [plan, max]
    );
  await license("PROYECTO", 1);
  await license("EMPRESA", 5);
  await license("EMPRESA", 10);
  await assert.rejects(license("PROYECTO", 2), /plan_quota/);
  await assert.rejects(license("EMPRESA", 11), /plan_quota/);

  const { rows } = await db.query<{ gap_percent: string }>(
    `INSERT INTO report_snapshots
       (trimble_project_id, label, cut_date, global_percent, design_percent, model_percent, created_by)
     VALUES ('p1', 'Corte 1', '2026-12-22', 70, 60, 82.5, 'a@b.co') RETURNING gap_percent`
  );
  assert.equal(Number(rows[0].gap_percent), -22.5);
  await db.close();
});
