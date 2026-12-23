import { PoolClient } from "pg";
import { AppError } from "../middleware/errorHandler";
import { AuthorizedProject, CompanyLicense, LicenseRequest, LicenseStore } from "../types/license";
import { getDbPool, withTransaction } from "./db";
import { addMonths, LICENSE_MONTHS, parsePlan, quotaExceeded } from "./licenseRules";

const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} no encontrada.`);
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

const REQUESTS = `SELECT * FROM public.license_requests`;
const LICENSES = `
  SELECT cl.*, (SELECT COUNT(*) FROM public.authorized_projects ap
                WHERE ap.license_id = cl.id AND ap.is_active)::int AS used_projects
  FROM public.company_licenses cl`;
const PROJECTS = `
  SELECT ap.*, cl.company_name, cl.plan_code, cl.status AS license_status, cl.expires_at,
         (SELECT r.user_email FROM public.project_user_roles r
          WHERE r.trimble_project_id = ap.trimble_project_id AND r.is_active
            AND r.role_code = 'COORDINADOR_BIM' ORDER BY r.created_at LIMIT 1) AS coordinator_email,
         (SELECT COUNT(*) FROM public.project_user_roles r
          WHERE r.trimble_project_id = ap.trimble_project_id AND r.is_active)::int AS user_count
  FROM public.authorized_projects ap
  JOIN public.company_licenses cl ON cl.id = ap.license_id`;

const effectiveStatus = (status: CompanyLicense["status"], expiresAt: unknown) =>
  status === "ACTIVA" && new Date(expiresAt as string) <= new Date() ? "VENCIDA" : status;

const toRequest = (r: any): LicenseRequest => ({
  id: r.id,
  projectId: r.trimble_project_id,
  projectName: r.project_name,
  companyName: r.company_name,
  requesterEmail: r.requester_email,
  planCode: r.plan_code,
  requestedProjects: r.requested_projects,
  paymentMethod: r.payment_method,
  paymentStatus: r.payment_status,
  amountInCents: Number(r.amount_in_cents),
  currency: "COP",
  status: r.status,
  paymentReference: r.payment_reference,
  notes: r.notes,
  reviewedBy: r.reviewed_by,
  createdAt: iso(r.created_at)!,
});

const toLicense = (r: any): CompanyLicense => ({
  id: r.id,
  companyName: r.company_name,
  contactEmail: r.contact_email,
  planCode: r.plan_code,
  maxProjects: r.max_projects,
  usedProjects: r.used_projects,
  status: effectiveStatus(r.status, r.expires_at),
  startsAt: iso(r.starts_at)!,
  expiresAt: iso(r.expires_at)!,
});

const toProject = (r: any): AuthorizedProject => ({
  id: r.id,
  trimbleProjectId: r.trimble_project_id,
  projectName: r.project_name,
  licenseId: r.license_id,
  companyName: r.company_name,
  planCode: r.plan_code,
  licenseStatus: effectiveStatus(r.license_status, r.expires_at),
  coordinatorEmail: r.coordinator_email,
  userCount: r.user_count,
  isActive: r.is_active,
});

const audit = (db: PoolClient, projectId: string | null, actor: string, action: string, payload: unknown) =>
  db.query(
    `INSERT INTO public.audit_logs (trimble_project_id, user_email, action, payload) VALUES ($1, $2, $3, $4)`,
    [projectId, actor, action, JSON.stringify(payload)]
  );

/** Bloquea la licencia para que dos altas a la vez no superen el cupo. */
async function lockLicense(db: PoolClient, id: string) {
  const { rows } = await db.query(`SELECT * FROM public.company_licenses WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw notFound("Licencia");
  const used = await db.query(
    `SELECT COUNT(*)::int AS used FROM public.authorized_projects WHERE license_id = $1 AND is_active`,
    [id]
  );
  return { ...rows[0], used: used.rows[0].used as number };
}

async function assertQuota(db: PoolClient, licenseId: string) {
  const license = await lockLicense(db, licenseId);
  if (license.used >= license.max_projects) throw quotaExceeded(license.used, license.max_projects);
}

const setCoordinator = (db: PoolClient, projectId: string, email: string, actor: string) =>
  db.query(
    `INSERT INTO public.project_user_roles (trimble_project_id, user_email, role_code, assigned_by)
     VALUES ($1, LOWER($2), 'COORDINADOR_BIM', $3)
     ON CONFLICT (trimble_project_id, user_email) DO UPDATE
       SET role_code = 'COORDINADOR_BIM', allowed_disciplines = '{}', is_active = TRUE, assigned_by = EXCLUDED.assigned_by`,
    [projectId, email, actor]
  );

/** Renueva la licencia del mismo plan o crea una nueva, y habilita el proyecto. */
async function approve(db: PoolClient, request: any, reviewer: string) {
  const projectId: string = request.trimble_project_id;
  const current = await db.query(
    `SELECT cl.* FROM public.authorized_projects ap JOIN public.company_licenses cl ON cl.id = ap.license_id
     WHERE ap.trimble_project_id = $1 FOR UPDATE`,
    [projectId]
  );
  const previous = current.rows[0];
  let licenseId: string;

  if (previous?.plan_code === request.plan_code) {
    licenseId = previous.id;
    const from = new Date(Math.max(Date.now(), new Date(previous.expires_at).getTime()));
    // A license the Super Admin suspended stays suspended even if someone pays.
    await db.query(
      `UPDATE public.company_licenses
       SET expires_at = $2, max_projects = GREATEST(max_projects, $3), updated_at = NOW(),
           status = CASE WHEN status = 'VENCIDA' THEN 'ACTIVA' ELSE status END
       WHERE id = $1`,
      [licenseId, addMonths(from, LICENSE_MONTHS).toISOString(), request.requested_projects]
    );
  } else {
    const created = await db.query(
      `INSERT INTO public.company_licenses (company_name, contact_email, plan_code, max_projects, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        request.company_name, request.requester_email, request.plan_code, request.requested_projects,
        addMonths(new Date(), LICENSE_MONTHS).toISOString(),
      ]
    );
    licenseId = created.rows[0].id;
    await db.query(
      `INSERT INTO public.authorized_projects (trimble_project_id, project_name, license_id, authorized_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (trimble_project_id) DO UPDATE SET license_id = EXCLUDED.license_id, updated_at = NOW()`,
      [projectId, request.project_name, licenseId, reviewer]
    );
  }

  const coordinator = await db.query(
    `SELECT 1 FROM public.project_user_roles
     WHERE trimble_project_id = $1 AND role_code = 'COORDINADOR_BIM' AND is_active LIMIT 1`,
    [projectId]
  );
  if (!coordinator.rows[0]) await setCoordinator(db, projectId, request.requester_email, reviewer);

  const updated = await db.query(
    `UPDATE public.license_requests
     SET status = 'APROBADA', payment_status = 'PAGADO', license_id = $2, reviewed_by = $3, reviewed_at = NOW()
     WHERE id = $1 RETURNING *`,
    [request.id, licenseId, reviewer]
  );
  await audit(db, projectId, reviewer, "LICENCIA_APROBADA", { requestId: request.id, licenseId });
  return toRequest(updated.rows[0]);
}

async function lockRequest(db: PoolClient, id: string) {
  const { rows } = await db.query(`${REQUESTS} WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw notFound("Solicitud");
  return rows[0];
}

async function findProject(db: PoolClient, id: string) {
  return toProject((await db.query(`${PROJECTS} WHERE ap.id = $1`, [id])).rows[0]);
}

export const dbLicenseStore: LicenseStore = {
  async currentMaxProjects(projectId, planCode) {
    const { rows } = await getDbPool().query(
      `SELECT cl.max_projects FROM public.authorized_projects ap
       JOIN public.company_licenses cl ON cl.id = ap.license_id
       WHERE ap.trimble_project_id = $1 AND cl.plan_code = $2`,
      [projectId, planCode]
    );
    return rows[0]?.max_projects ?? null;
  },

  async createRequest(r) {
    const { rows } = await getDbPool().query(
      `INSERT INTO public.license_requests
         (trimble_project_id, project_name, company_name, requester_email, plan_code, requested_projects,
          payment_method, payment_status, amount_in_cents, payment_reference, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [
        r.projectId, r.projectName, r.companyName, r.requesterEmail, r.planCode, r.requestedProjects,
        r.paymentMethod, r.paymentMethod === "MANUAL" ? "POR_VERIFICAR" : "SIN_PAGO", r.amountInCents,
        r.paymentReference, r.notes,
      ]
    );
    return toRequest(rows[0]);
  },

  async listRequests(filter) {
    const { rows } = filter
      ? await getDbPool().query(
          `${REQUESTS} WHERE trimble_project_id = $1 AND requester_email = $2 ORDER BY created_at DESC LIMIT 200`,
          [filter.projectId, filter.requesterEmail]
        )
      : await getDbPool().query(`${REQUESTS} ORDER BY created_at DESC LIMIT 200`);
    return rows.map(toRequest);
  },

  approveRequest: (id, reviewer) =>
    withTransaction(async (db) => {
      const request = await lockRequest(db, id);
      return request.status === "APROBADA" ? toRequest(request) : approve(db, request, reviewer);
    }),

  rejectRequest: (id, reviewer, notes) =>
    withTransaction(async (db) => {
      const request = await lockRequest(db, id);
      if (request.status === "APROBADA") {
        throw new AppError(409, "REQUEST_ALREADY_APPROVED", "La solicitud ya fue aprobada. Suspende la licencia si hace falta.");
      }
      const { rows } = await db.query(
        `UPDATE public.license_requests
         SET status = 'RECHAZADA', reviewed_by = $2, reviewed_at = NOW(), notes = COALESCE($3, notes)
         WHERE id = $1 RETURNING *`,
        [id, reviewer, notes]
      );
      await audit(db, request.trimble_project_id, reviewer, "LICENCIA_RECHAZADA", { requestId: id });
      return toRequest(rows[0]);
    }),

  applyPayment: (tx) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `${REQUESTS} WHERE payment_reference = $1 AND payment_method = 'WOMPI' FOR UPDATE`,
        [tx.reference]
      );
      const request = rows[0];
      if (!request) return; // Reference from another app on the same Wompi account
      const log = (action: string) =>
        audit(db, request.trimble_project_id, "wompi", action, { requestId: request.id, transactionId: tx.id, status: tx.status });

      if (request.wompi_transaction_id === tx.id && tx.status === "APPROVED") return; // Wompi retry
      if (request.payment_status === "PAGADO") {
        await log(tx.status === "APPROVED" ? "WOMPI_PAGO_DUPLICADO" : "WOMPI_CAMBIO_TRAS_PAGO");
        return;
      }
      if (tx.status !== "APPROVED") {
        await db.query(`UPDATE public.license_requests SET payment_status = 'FALLIDO' WHERE id = $1`, [request.id]);
        return;
      }
      if (tx.currency !== "COP" || tx.amountInCents !== Number(request.amount_in_cents)) {
        await log("WOMPI_MONTO_NO_COINCIDE");
        return;
      }
      await db.query(
        `UPDATE public.license_requests SET payment_status = 'PAGADO', wompi_transaction_id = $2 WHERE id = $1`,
        [request.id, tx.id]
      );
      if (request.status === "RECHAZADA") {
        await log("WOMPI_PAGO_DE_SOLICITUD_RECHAZADA");
        return;
      }
      await approve(db, request, "wompi");
    }),

  async listLicenses() {
    return (await getDbPool().query(`${LICENSES} ORDER BY cl.company_name`)).rows.map(toLicense);
  },

  createLicense: (input, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO public.company_licenses (company_name, contact_email, plan_code, max_projects, expires_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING *, 0 AS used_projects`,
        [input.companyName, input.contactEmail, input.planCode, input.maxProjects, input.expiresAt.toISOString()]
      );
      await audit(db, null, actor, "LICENCIA_CREADA", { licenseId: rows[0].id });
      return toLicense(rows[0]);
    }),

  updateLicense: (id, changes, actor) =>
    withTransaction(async (db) => {
      const license = await lockLicense(db, id);
      if (changes.maxProjects !== undefined) {
        parsePlan(license.plan_code, changes.maxProjects);
        if (changes.maxProjects < license.used) throw quotaExceeded(license.used, changes.maxProjects);
      }
      await db.query(
        `UPDATE public.company_licenses
         SET status = COALESCE($2, status), max_projects = COALESCE($3, max_projects),
             expires_at = COALESCE($4, expires_at), updated_at = NOW()
         WHERE id = $1`,
        [id, changes.status ?? null, changes.maxProjects ?? null, changes.expiresAt?.toISOString() ?? null]
      );
      await audit(db, null, actor, "LICENCIA_MODIFICADA", { licenseId: id, ...changes });
      return toLicense((await db.query(`${LICENSES} WHERE cl.id = $1`, [id])).rows[0]);
    }),

  async listProjects() {
    return (await getDbPool().query(`${PROJECTS} ORDER BY ap.project_name`)).rows.map(toProject);
  },

  enableProject: (input, actor) =>
    withTransaction(async (db) => {
      await assertQuota(db, input.licenseId);
      const { rows } = await db.query(
        `INSERT INTO public.authorized_projects (trimble_project_id, project_name, license_id, authorized_by)
         VALUES ($1, $2, $3, $4) ON CONFLICT (trimble_project_id) DO NOTHING RETURNING id`,
        [input.trimbleProjectId, input.projectName, input.licenseId, actor]
      );
      if (!rows[0]) throw new AppError(409, "PROJECT_ALREADY_AUTHORIZED", "Este proyecto ya está registrado.");
      if (input.coordinatorEmail) await setCoordinator(db, input.trimbleProjectId, input.coordinatorEmail, actor);
      await audit(db, input.trimbleProjectId, actor, "PROYECTO_HABILITADO", { licenseId: input.licenseId });
      return findProject(db, rows[0].id);
    }),

  setProjectActive: (id, isActive, actor) =>
    withTransaction(async (db) => {
      const { rows } = await db.query(`SELECT * FROM public.authorized_projects WHERE id = $1`, [id]);
      const project = rows[0];
      if (!project) throw new AppError(404, "NOT_FOUND", "Proyecto no encontrado.");
      if (isActive && !project.is_active) await assertQuota(db, project.license_id);
      await db.query(
        `UPDATE public.authorized_projects SET is_active = $2, updated_at = NOW() WHERE id = $1`,
        [id, isActive]
      );
      await audit(db, project.trimble_project_id, actor, isActive ? "PROYECTO_ACTIVADO" : "PROYECTO_DESACTIVADO", {});
      return findProject(db, id);
    }),

  async masterToken() {
    const { rows } = await getDbPool().query(`SELECT rotated_at FROM public.oauth_tokens WHERE provider = 'TRIMBLE_MASTER'`);
    return { connected: Boolean(rows[0]?.rotated_at), rotatedAt: iso(rows[0]?.rotated_at) };
  },
};
