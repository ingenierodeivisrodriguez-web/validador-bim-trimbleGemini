import { Pool } from "pg";
import { env } from "../config/env";
import {
  ChecklistItem,
  MilestoneItem,
  ModelChangeItem,
  UserRole,
} from "../types/validator";

let pool: Pool | null = null;

export function getDbPool(): Pool {
  if (!pool) {
    if (!env.databaseUrl) {
      throw new Error("DATABASE_URL no está configurada en .env.");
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

export async function getUserRoleFromDb(
  projectId: string,
  userEmail: string
): Promise<UserRole> {
  const db = getDbPool();
  const res = await db.query<{ role_code: UserRole }>(
    `SELECT role_code FROM public.project_user_roles
     WHERE trimble_project_id = $1 AND user_email = $2 AND is_active = TRUE
     LIMIT 1`,
    [projectId, userEmail]
  );
  return res.rows[0]?.role_code || "LECTOR_GERENCIA";
}

export async function getChecklistFromDb(projectId: string): Promise<ChecklistItem[]> {
  const db = getDbPool();
  const res = await db.query(
    `SELECT id, discipline, title, description, source_type, status, weight,
            evidence_pdf_name, evidence_pdf_page, linked_element_id, linked_todo_id
     FROM public.checklist_items
     WHERE trimble_project_id = $1
     ORDER BY discipline, title`,
    [projectId]
  );
  return res.rows.map((r) => ({
    id: r.id,
    discipline: r.discipline,
    title: r.title,
    description: r.description || "",
    sourceType: r.source_type,
    status: r.status,
    weight: r.weight,
    evidencePdfName: r.evidence_pdf_name || undefined,
    evidencePdfPage: r.evidence_pdf_page || undefined,
    linkedElementId: r.linked_element_id || undefined,
    linkedTodoId: r.linked_todo_id || undefined,
  }));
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
  globalPercent: number
): Promise<MilestoneItem[]> {
  const db = getDbPool();
  const res = await db.query(
    `SELECT id, name, sort_order, status, gate_min_percent, due_date
     FROM public.milestones
     WHERE trimble_project_id = $1
     ORDER BY sort_order ASC`,
    [projectId]
  );
  return res.rows.map((r) => {
    const locked = r.status === "PENDIENTE" && globalPercent < r.gate_min_percent;
    return {
      id: r.id,
      name: r.name,
      order: r.sort_order,
      status: r.status,
      gateMinPercent: r.gate_min_percent,
      dueDate: String(r.due_date).slice(0, 10),
      isGateLocked: locked,
      lockReason: locked ? `Candado <${r.gate_min_percent}%` : undefined,
    };
  });
}

export async function getChangesFromDb(projectId: string): Promise<ModelChangeItem[]> {
  const db = getDbPool();
  const res = await db.query(
    `SELECT id, element_id, element_name, category, change_type, detail_summary,
            previous_value, new_value, revalidated
     FROM public.model_changes
     WHERE trimble_project_id = $1
     ORDER BY created_at DESC`,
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
  }));
}

export async function getAdminDataFromDb(projectId: string) {
  const db = getDbPool();
  const roles = await db.query(
    `SELECT id, user_email, role_code, is_active, assigned_by
     FROM public.project_user_roles
     WHERE trimble_project_id = $1
     ORDER BY created_at ASC`,
    [projectId]
  );
  const rules = await db.query(
    `SELECT id, discipline, model_folder_path, docs_folder_path, ai_enabled
     FROM public.ai_folder_rules
     WHERE trimble_project_id = $1
     ORDER BY discipline ASC`,
    [projectId]
  );
  return {
    roles: roles.rows,
    folderRules: rules.rows,
  };
}
