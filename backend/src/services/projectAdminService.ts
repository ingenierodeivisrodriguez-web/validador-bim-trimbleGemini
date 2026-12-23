import { PoolClient } from "pg";
import { AdminDiscipline, DisciplineChanges, ProjectAdminStore } from "../types/projectAdmin";
import { getDbPool, withTransaction } from "./db";
import { defaultFolders, disciplineExists, disciplineInUse, disciplineNotFound, lastCoordinator } from "./projectAdminRules";

const DISCIPLINES = `
  SELECT d.code, d.name, d.weight, d.is_critical, d.is_active,
         f.model_folder_path, f.docs_folder_path, COALESCE(f.ai_enabled, FALSE) AS ai_enabled
  FROM public.project_disciplines d
  LEFT JOIN public.ai_folder_rules f
    ON f.trimble_project_id = d.trimble_project_id AND f.discipline = d.code
  WHERE d.trimble_project_id = $1`;
const ROLE_COLUMNS = "id, user_email, role_code, allowed_disciplines, is_active, assigned_by";

const toDiscipline = (r: any): AdminDiscipline => ({
  code: r.code,
  name: r.name,
  weight: Number(r.weight),
  isCritical: r.is_critical,
  isActive: r.is_active,
  modelFolderPath: r.model_folder_path,
  docsFolderPath: r.docs_folder_path,
  aiEnabled: r.ai_enabled,
});

export const audit = (db: PoolClient, projectId: string, actor: string, action: string, payload: unknown) =>
  db.query(
    `INSERT INTO public.audit_logs (trimble_project_id, user_email, action, payload) VALUES ($1, $2, $3, $4)`,
    [projectId, actor, action, JSON.stringify(payload)]
  );

/** Al cambiar una ruta se olvida el id de la carpeta anterior, que ya no corresponde. */
async function saveFolders(db: PoolClient, projectId: string, code: string, changes: DisciplineChanges) {
  const folders = defaultFolders(code);
  await db.query(
    `INSERT INTO public.ai_folder_rules AS f
       (trimble_project_id, discipline, model_folder_path, docs_folder_path, ai_enabled)
     VALUES ($1, $2, COALESCE($3::text, $6), COALESCE($4::text, $7), COALESCE($5::boolean, TRUE))
     ON CONFLICT (trimble_project_id, discipline) DO UPDATE SET
       model_folder_id = CASE WHEN COALESCE($3::text, f.model_folder_path) = f.model_folder_path THEN f.model_folder_id END,
       docs_folder_id = CASE WHEN COALESCE($4::text, f.docs_folder_path) = f.docs_folder_path THEN f.docs_folder_id END,
       model_folder_path = COALESCE($3::text, f.model_folder_path),
       docs_folder_path = COALESCE($4::text, f.docs_folder_path),
       ai_enabled = COALESCE($5::boolean, f.ai_enabled),
       updated_at = NOW()`,
    [
      projectId, code, changes.modelFolderPath ?? null, changes.docsFolderPath ?? null, changes.aiEnabled ?? null,
      folders.model, folders.docs,
    ]
  );
}

const findDiscipline = async (db: PoolClient, projectId: string, code: string) =>
  toDiscipline((await db.query(`${DISCIPLINES} AND d.code = $2`, [projectId, code])).rows[0]);

export const dbProjectAdminStore: ProjectAdminStore = {
  async listDisciplines(projectId) {
    const { rows } = await getDbPool().query(
      `${DISCIPLINES} ORDER BY d.is_active DESC, d.is_critical DESC, d.sort_order, d.name`,
      [projectId]
    );
    return rows.map(toDiscipline);
  },

  createDiscipline: (projectId, input, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO public.project_disciplines
           (trimble_project_id, code, name, weight, is_critical, is_active, sort_order)
         SELECT $1, $2, $3, $4, $5, $6, COALESCE(MAX(sort_order), 0) + 1
         FROM public.project_disciplines WHERE trimble_project_id = $1
         ON CONFLICT (trimble_project_id, code) DO NOTHING RETURNING code`,
        [projectId, input.code, input.name, input.weight ?? 1, input.isCritical ?? false, input.isActive ?? true]
      );
      if (!rows[0]) throw disciplineExists(input.code);
      await saveFolders(db, projectId, input.code, input);
      await audit(db, projectId, actor, "DISCIPLINA_CREADA", input);
      return findDiscipline(db, projectId, input.code);
    }),

  updateDiscipline: (projectId, code, changes, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `UPDATE public.project_disciplines
         SET name = COALESCE($3, name), weight = COALESCE($4, weight),
             is_critical = COALESCE($5, is_critical), is_active = COALESCE($6, is_active)
         WHERE trimble_project_id = $1 AND code = $2 RETURNING code`,
        [projectId, code, changes.name ?? null, changes.weight ?? null, changes.isCritical ?? null, changes.isActive ?? null]
      );
      if (!rows[0]) throw disciplineNotFound();
      if ([changes.modelFolderPath, changes.docsFolderPath, changes.aiEnabled].some((v) => v !== undefined)) {
        await saveFolders(db, projectId, code, changes);
      }
      await audit(db, projectId, actor, "DISCIPLINA_MODIFICADA", { code, ...changes });
      return findDiscipline(db, projectId, code);
    }),

  deleteDiscipline: (projectId, code, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `SELECT 1 FROM public.project_disciplines WHERE trimble_project_id = $1 AND code = $2 FOR UPDATE`,
        [projectId, code]
      );
      if (!rows[0]) throw disciplineNotFound();
      const items = await db.query(
        `SELECT COUNT(*)::int AS total FROM public.checklist_items WHERE trimble_project_id = $1 AND discipline = $2`,
        [projectId, code]
      );
      if (items.rows[0].total > 0) throw disciplineInUse(items.rows[0].total);
      await db.query(`DELETE FROM public.ai_folder_rules WHERE trimble_project_id = $1 AND discipline = $2`, [projectId, code]);
      await db.query(
        `UPDATE public.project_user_roles SET allowed_disciplines = ARRAY_REMOVE(allowed_disciplines, $2)
         WHERE trimble_project_id = $1 AND $2 = ANY(allowed_disciplines)`,
        [projectId, code]
      );
      await db.query(`DELETE FROM public.project_disciplines WHERE trimble_project_id = $1 AND code = $2`, [projectId, code]);
      await audit(db, projectId, actor, "DISCIPLINA_BORRADA", { code });
    }),

  async listRoles(projectId) {
    const { rows } = await getDbPool().query(
      `SELECT ${ROLE_COLUMNS} FROM public.project_user_roles WHERE trimble_project_id = $1 ORDER BY created_at`,
      [projectId]
    );
    return rows;
  },

  async listFolderRules(projectId) {
    const { rows } = await getDbPool().query(
      `SELECT id, discipline, model_folder_path, docs_folder_path, ai_enabled
       FROM public.ai_folder_rules WHERE trimble_project_id = $1 ORDER BY discipline`,
      [projectId]
    );
    return rows;
  },

  saveRole: (projectId, email, role, actor) =>
    withTransaction(async (db) => {
      // Locked so that two coordinators cannot remove each other at the same time.
      const { rows: coordinators } = await db.query(
        `SELECT LOWER(user_email) AS email FROM public.project_user_roles
         WHERE trimble_project_id = $1 AND role_code = 'COORDINADOR_BIM' AND is_active ORDER BY id FOR UPDATE`,
        [projectId]
      );
      const staysCoordinator = role.role_code === "COORDINADOR_BIM" && role.is_active;
      if (!staysCoordinator && coordinators.length > 0 && coordinators.every((c) => c.email === email.toLowerCase())) {
        throw lastCoordinator();
      }
      // Older rows may keep capital letters: reuse them instead of adding a second role
      const stored = await db.query(
        `SELECT user_email FROM public.project_user_roles
         WHERE trimble_project_id = $1 AND LOWER(user_email) = LOWER($2) LIMIT 1`,
        [projectId, email]
      );
      const { rows } = await db.query(
        `INSERT INTO public.project_user_roles
           (trimble_project_id, user_email, role_code, allowed_disciplines, is_active, assigned_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (trimble_project_id, user_email) DO UPDATE
           SET role_code = EXCLUDED.role_code, allowed_disciplines = EXCLUDED.allowed_disciplines,
               is_active = EXCLUDED.is_active, assigned_by = EXCLUDED.assigned_by
         RETURNING ${ROLE_COLUMNS}`,
        [projectId, stored.rows[0]?.user_email ?? email, role.role_code, role.allowed_disciplines, role.is_active, actor]
      );
      await audit(db, projectId, actor, "ROL_GUARDADO", { email, ...role });
      return rows[0];
    }),
};
