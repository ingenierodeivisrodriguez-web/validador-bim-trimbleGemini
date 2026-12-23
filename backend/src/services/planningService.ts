import { PoolClient } from "pg";
import { PlanningStore, StoredMilestone } from "../types/planning";
import { CHECKLIST_COLUMNS, toChecklistItem, withTransaction } from "./db";
import { itemNotFound, milestoneCompleted, milestoneNotFound } from "./planningRules";
import { audit } from "./projectAdminService";

/** Ordena los hitos por fecha y deja en curso el primero sin aprobar. */
export async function syncMilestones(db: PoolClient, projectId: string): Promise<void> {
  await db.query(
    `WITH ordered AS (
       SELECT id, status, ROW_NUMBER() OVER (ORDER BY due_date, sort_order, id) AS pos
       FROM public.milestones WHERE trimble_project_id = $1
     )
     UPDATE public.milestones m
     SET sort_order = o.pos,
         status = CASE
           WHEN o.status = 'COMPLETADO' THEN 'COMPLETADO'
           WHEN o.pos = (SELECT MIN(pos) FROM ordered WHERE status <> 'COMPLETADO') THEN 'EN_CURSO'
           ELSE 'PENDIENTE' END
     FROM ordered o WHERE m.id = o.id`,
    [projectId]
  );
}

async function findMilestone(db: PoolClient, projectId: string, id: string): Promise<StoredMilestone> {
  const { rows } = await db.query(
    `SELECT id, name, sort_order AS "order", status, gate_min_percent AS "gateMinPercent",
            TO_CHAR(due_date, 'YYYY-MM-DD') AS "dueDate"
     FROM public.milestones WHERE trimble_project_id = $1 AND id::text = $2 FOR UPDATE`,
    [projectId, id]
  );
  if (!rows[0]) throw milestoneNotFound();
  return rows[0];
}

async function findEditableMilestone(db: PoolClient, projectId: string, id: string) {
  const milestone = await findMilestone(db, projectId, id);
  if (milestone.status === "COMPLETADO") throw milestoneCompleted();
}

export const dbPlanningStore: PlanningStore = {
  createMilestone: (projectId, input, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO public.milestones (trimble_project_id, name, sort_order, status, gate_min_percent, due_date)
         SELECT $1, $2, COALESCE(MAX(sort_order), 0) + 1, 'PENDIENTE', $3, $4::date
         FROM public.milestones WHERE trimble_project_id = $1 RETURNING id`,
        [projectId, input.name, input.gateMinPercent, input.dueDate]
      );
      await syncMilestones(db, projectId);
      await audit(db, projectId, actor, "HITO_CREADO", input);
      return findMilestone(db, projectId, rows[0].id);
    }),

  updateMilestone: (projectId, id, changes, actor) =>
    withTransaction(async (db) => {
      await findEditableMilestone(db, projectId, id);
      await db.query(
        `UPDATE public.milestones
         SET name = COALESCE($2, name), gate_min_percent = COALESCE($3, gate_min_percent), due_date = COALESCE($4::date, due_date)
         WHERE id = $1`,
        [id, changes.name ?? null, changes.gateMinPercent ?? null, changes.dueDate ?? null]
      );
      await syncMilestones(db, projectId);
      await audit(db, projectId, actor, "HITO_MODIFICADO", { id, ...changes });
      return findMilestone(db, projectId, id);
    }),

  deleteMilestone: (projectId, id, actor) =>
    withTransaction(async (db) => {
      await findEditableMilestone(db, projectId, id);
      const { rows } = await db.query(`DELETE FROM public.milestones WHERE id = $1 RETURNING name`, [id]);
      await syncMilestones(db, projectId);
      await audit(db, projectId, actor, "HITO_BORRADO", { id, name: rows[0].name });
    }),

  createItem: (projectId, input, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO public.checklist_items
           (trimble_project_id, discipline, title, description, source_type, status, weight, validation_scope, updated_by)
         VALUES ($1, $2, $3, $4, 'MANUAL', 'PENDIENTE', $5, $6, $7) RETURNING ${CHECKLIST_COLUMNS}`,
        [projectId, input.discipline, input.title, input.description, input.weight, input.validationScope, actor]
      );
      const item = toChecklistItem(rows[0]);
      await audit(db, projectId, actor, "ITEM_CREADO", { id: item.id, ...input });
      return item;
    }),

  updateItem: (projectId, id, changes, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `UPDATE public.checklist_items
         SET discipline = COALESCE($3, discipline), title = COALESCE($4, title), description = COALESCE($5, description),
             weight = COALESCE($6, weight), validation_scope = COALESCE($7, validation_scope),
             updated_by = $8, updated_at = NOW()
         WHERE trimble_project_id = $1 AND id::text = $2 RETURNING ${CHECKLIST_COLUMNS}`,
        [
          projectId, id, changes.discipline ?? null, changes.title ?? null, changes.description ?? null,
          changes.weight ?? null, changes.validationScope ?? null, actor,
        ]
      );
      if (!rows[0]) throw itemNotFound();
      await audit(db, projectId, actor, "ITEM_MODIFICADO", { id, ...changes });
      return toChecklistItem(rows[0]);
    }),

  deleteItem: (projectId, id, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `DELETE FROM public.checklist_items WHERE trimble_project_id = $1 AND id::text = $2 RETURNING ${CHECKLIST_COLUMNS}`,
        [projectId, id]
      );
      if (!rows[0]) throw itemNotFound();
      await audit(db, projectId, actor, "ITEM_BORRADO", toChecklistItem(rows[0]));
    }),
};
