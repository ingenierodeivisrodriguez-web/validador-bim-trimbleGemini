import { Pool, PoolClient } from "pg";
import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";
import { evaluateGate } from "./progressService";
import { DetectedChange } from "./versionCompare";
import {
  ChecklistItem,
  MilestoneItem,
  ModelChangeItem,
  ProjectDiscipline,
  ProjectProgress,
  UserAccess,
} from "../types/validator";

let pool: Pool | null = null;

export function getDbPool(): Pool {
  if (!pool) {
    if (!env.databaseUrl) {
      throw new AppError(503, "DB_NOT_CONFIGURED", "La base de datos no está configurada en el servidor.");
    }
    pool = new Pool({
      connectionString: env.databaseUrl,
      ssl: env.databaseUrl.includes("supabase")
        ? { rejectUnauthorized: false }
        : undefined,
    });
  }
  return pool;
}

/** Solo para pruebas: usa otra conexión en lugar de DATABASE_URL. */
export function setDbPool(custom: Pool): void {
  pool = custom;
}

export async function withTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getDbPool().connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Null si el usuario no tiene un rol asignado en el proyecto. */
export async function getUserAccessFromDb(
  projectId: string,
  userEmail: string
): Promise<(UserAccess & { isActive: boolean }) | null> {
  const res = await getDbPool().query(
    `SELECT role_code, allowed_disciplines, is_active FROM public.project_user_roles
     WHERE trimble_project_id = $1 AND LOWER(user_email) = LOWER($2)
     LIMIT 1`,
    [projectId, userEmail]
  );
  const row = res.rows[0];
  return row ? { role: row.role_code, allowedDisciplines: row.allowed_disciplines, isActive: row.is_active } : null;
}

export async function getLicenseFromDb(projectId: string) {
  const res = await getDbPool().query(
    `SELECT ap.is_active AS "projectActive", cl.status,
            cl.starts_at <= NOW() AS started, cl.expires_at <= NOW() AS expired
     FROM public.authorized_projects ap
     JOIN public.company_licenses cl ON cl.id = ap.license_id
     WHERE ap.trimble_project_id = $1`,
    [projectId]
  );
  return res.rows[0] as
    | { projectActive: boolean; status: string; started: boolean; expired: boolean }
    | undefined;
}

export async function getDisciplinesFromDb(projectId: string): Promise<ProjectDiscipline[]> {
  const res = await getDbPool().query(
    `SELECT code, name, weight, is_critical FROM public.project_disciplines
     WHERE trimble_project_id = $1 AND is_active = TRUE
     ORDER BY is_critical DESC, sort_order, name`,
    [projectId]
  );
  return res.rows.map((r) => ({
    code: r.code,
    name: r.name,
    weight: Number(r.weight),
    isCritical: r.is_critical,
  }));
}

type ProjectTable = "checklist_items" | "model_changes" | "milestones";

/** Proyecto al que pertenece un registro, para validar licencia y rol. */
export async function getOwnerProjectId(table: ProjectTable, id: string): Promise<string | null> {
  const res = await getDbPool().query(
    `SELECT trimble_project_id FROM public.${table} WHERE id = $1`,
    [id]
  );
  return res.rows[0]?.trimble_project_id ?? null;
}

export async function getChecklistDiscipline(itemId: string): Promise<string | null> {
  const res = await getDbPool().query(`SELECT discipline FROM public.checklist_items WHERE id = $1`, [itemId]);
  return res.rows[0]?.discipline ?? null;
}

export async function writeAuditLog(projectId: string, userEmail: string, action: string, payload: unknown) {
  await getDbPool().query(
    `INSERT INTO public.audit_logs (trimble_project_id, user_email, action, payload) VALUES ($1, $2, $3, $4)`,
    [projectId, userEmail, action, JSON.stringify(payload)]
  );
}

export const CHECKLIST_COLUMNS = `id, discipline, title, description, source_type, status, weight, validation_scope,
  evidence_pdf_name, evidence_pdf_page, linked_element_id, linked_todo_id`;

export const toChecklistItem = (r: any): ChecklistItem => ({
  id: r.id,
  discipline: r.discipline,
  title: r.title,
  description: r.description || "",
  sourceType: r.source_type,
  status: r.status,
  weight: r.weight,
  validationScope: r.validation_scope || undefined,
  evidencePdfName: r.evidence_pdf_name || undefined,
  evidencePdfPage: r.evidence_pdf_page || undefined,
  linkedElementId: r.linked_element_id || undefined,
  linkedTodoId: r.linked_todo_id || undefined,
});

export async function getChecklistFromDb(projectId: string): Promise<ChecklistItem[]> {
  const res = await getDbPool().query(
    `SELECT ${CHECKLIST_COLUMNS} FROM public.checklist_items
     WHERE trimble_project_id = $1
     ORDER BY discipline, title`,
    [projectId]
  );
  return res.rows.map(toChecklistItem);
}

export async function getChecklistItem(itemId: string): Promise<ChecklistItem | undefined> {
  const res = await getDbPool().query(`SELECT ${CHECKLIST_COLUMNS} FROM public.checklist_items WHERE id = $1`, [itemId]);
  return res.rows.map(toChecklistItem)[0];
}

export async function linkTodoInDb(itemId: string, todoId: string, userEmail: string): Promise<void> {
  await getDbPool().query(
    `UPDATE public.checklist_items SET linked_todo_id = $2, updated_by = $3, updated_at = NOW() WHERE id = $1`,
    [itemId, todoId, userEmail]
  );
}

export async function updateChecklistStatusInDb(
  itemId: string,
  status: ChecklistItem["status"],
  userEmail: string
) {
  const db = getDbPool();
  const res = await db.query(
    `UPDATE public.checklist_items
     SET status = $1, updated_by = $2, updated_at = NOW()
     WHERE id = $3
     RETURNING *`,
    [status, userEmail, itemId]
  );
  return res.rows[0] || null;
}

export async function getMilestonesFromDb(
  projectId: string,
  progress: ProjectProgress
): Promise<MilestoneItem[]> {
  const db = getDbPool();
  const res = await db.query(
    `SELECT id, name, sort_order, status, gate_min_percent,
            TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date
     FROM public.milestones
     WHERE trimble_project_id = $1
     ORDER BY sort_order ASC`,
    [projectId]
  );
  return res.rows.map((r) =>
    withGate(
      {
        id: r.id,
        name: r.name,
        order: r.sort_order,
        status: r.status,
        gateMinPercent: r.gate_min_percent,
        dueDate: r.due_date,
      },
      progress
    )
  );
}

export function withGate(
  milestone: Omit<MilestoneItem, "isGateLocked" | "lockReason">,
  progress: ProjectProgress
): MilestoneItem {
  const gate = evaluateGate(progress, milestone.gateMinPercent);
  const isGateLocked = milestone.status !== "COMPLETADO" && gate.blocked;
  return { ...milestone, isGateLocked, lockReason: isGateLocked ? gate.reason : undefined };
}

export async function getChangesFromDb(projectId: string): Promise<ModelChangeItem[]> {
  const db = getDbPool();
  const res = await db.query(
    `SELECT id, element_id, element_name, category, change_type, detail_summary,
            previous_value, new_value, revalidated, model_name, from_version, to_version, properties
     FROM public.model_changes
     WHERE trimble_project_id = $1
     ORDER BY created_at DESC, element_name`,
    [projectId]
  );
  return res.rows.map((r) => ({
    id: r.id,
    elementId: r.element_id,
    elementName: r.element_name,
    category: r.category || "BIM",
    changeType: r.change_type,
    detailSummary: r.detail_summary,
    previousValue: r.previous_value || undefined,
    newValue: r.new_value || undefined,
    revalidated: r.revalidated,
    modelName: r.model_name,
    fromVersion: r.from_version,
    toVersion: r.to_version,
    properties: Array.isArray(r.properties) ? r.properties : [],
  }));
}

/** Agrega al checklist un hallazgo de la IA que una persona aprobó. */
export async function insertFindingInDb(
  projectId: string, item: Omit<ChecklistItem, "id">, userEmail: string
): Promise<ChecklistItem> {
  const res = await getDbPool().query(
    `INSERT INTO public.checklist_items
       (trimble_project_id, discipline, title, description, source_type, status, weight, validation_scope,
        evidence_pdf_name, evidence_pdf_page, linked_element_id, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING ${CHECKLIST_COLUMNS}`,
    [
      projectId, item.discipline, item.title, item.description, item.sourceType, item.status, item.weight,
      item.validationScope ?? null, item.evidencePdfName ?? null, item.evidencePdfPage ?? null,
      item.linkedElementId ?? null, userEmail,
    ]
  );
  return toChecklistItem(res.rows[0]);
}

interface Comparison {
  modelFileId: string;
  modelName: string;
  discipline: string | null;
  fromVersion: string;
  toVersion: string;
}

/**
 * Guarda el resultado de una comparación. Al repetirla se reemplaza lo
 * pendiente, y lo que alguien ya revalidó se conserva.
 */
export async function saveChangesInDb(projectId: string, comparison: Comparison, changes: DetectedChange[]): Promise<void> {
  const key = [projectId, comparison.modelFileId, comparison.fromVersion, comparison.toVersion];
  const sameComparison = "trimble_project_id = $1 AND model_file_id = $2 AND from_version = $3 AND to_version = $4";
  await withTransaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key.join("|")]);
    await db.query(`DELETE FROM public.model_changes WHERE ${sameComparison} AND NOT revalidated`, key);
    await db.query(
      `INSERT INTO public.model_changes
         (trimble_project_id, model_file_id, from_version, to_version, model_name, discipline, element_id,
          element_name, category, change_type, detail_summary, previous_value, new_value, properties)
       SELECT $1, $2, $3, $4, $5, $6, c."elementId", c."elementName", c.category, c."changeType",
              c."detailSummary", c."previousValue", c."newValue", c.properties
       FROM jsonb_to_recordset($7::jsonb) AS c(
         "elementId" TEXT, "elementName" TEXT, category TEXT, "changeType" TEXT, "detailSummary" TEXT,
         "previousValue" TEXT, "newValue" TEXT, properties JSONB)
       WHERE NOT EXISTS (
         SELECT 1 FROM public.model_changes m
         WHERE m.trimble_project_id = $1 AND m.model_file_id = $2 AND m.from_version = $3 AND m.to_version = $4
           AND m.element_id = c."elementId" AND m.change_type = c."changeType")`,
      [...key, comparison.modelName, comparison.discipline, JSON.stringify(changes)]
    );
  });
}

export async function getProjectNameFromDb(projectId: string): Promise<string | null> {
  const res = await getDbPool().query(
    "SELECT project_name FROM public.authorized_projects WHERE trimble_project_id = $1", [projectId]
  );
  return res.rows[0]?.project_name ?? null;
}
