import { randomUUID } from "node:crypto";
import { Router } from "express";
import { env } from "../config/env";
import { demoLicenseStore } from "../demo/demoLicenses";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { assertProjectMember, isSuperAdmin, superAdminGuard } from "../middleware/identity";
import { assertActiveLicense } from "../middleware/licenseGuard";
import {
  addMonths, belowCurrentPlan, EMPRESA_MAX_PROJECTS, EMPRESA_MIN_PROJECTS, LICENSE_MONTHS, parsePlan, priceInCents,
} from "../services/licenseRules";
import { dbLicenseStore } from "../services/licenseService";
import { buildCheckoutUrl, isWompiConfigured, readWompiEvent } from "../services/wompiService";
import { LicenseChanges } from "../types/license";

const store = () => (env.demoMode ? demoLicenseStore : dbLicenseStore);
const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

function text(value: unknown, label: string, max = 200): string {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!clean || clean.length > max) throw invalid(`${label} es obligatorio (máximo ${max} caracteres).`);
  return clean;
}
function email(value: unknown, label: string): string {
  const clean = text(value, label).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw invalid(`${label} no es un correo válido.`);
  return clean;
}
function futureDate(value: unknown): Date {
  const date = new Date(typeof value === "string" ? value : NaN);
  if (Number.isNaN(date.getTime()) || date <= new Date()) throw invalid("El vencimiento debe ser una fecha futura.");
  return date;
}

/** Wompi llama aquí sin usuario: la garantía es la firma del evento. */
export const wompiWebhookRouter = Router();
wompiWebhookRouter.post("/webhooks/wompi", asyncHandler(async (req, res) => {
  const transaction = readWompiEvent(req.body);
  if (transaction) await store().applyPayment(transaction);
  return res.json({ received: true });
}));

export const licenseRouter = Router();

licenseRouter.get("/licenses/plans", (_req, res) => {
  res.json({
    currency: "COP",
    months: LICENSE_MONTHS,
    wompiAvailable: isWompiConfigured(),
    plans: [
      { planCode: "PROYECTO", minProjects: 1, maxProjects: 1, pricePerProjectInCents: priceInCents("PROYECTO", 1) },
      {
        planCode: "EMPRESA", minProjects: EMPRESA_MIN_PROJECTS, maxProjects: EMPRESA_MAX_PROJECTS,
        pricePerProjectInCents: priceInCents("EMPRESA", 1),
      },
    ],
  });
});

licenseRouter.get("/licenses/status/:projectId", asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  await assertProjectMember(req, projectId);
  const result = { projectId, isSuperAdmin: isSuperAdmin(req.userEmail) };
  try {
    await assertActiveLicense(projectId);
    return res.json({ ...result, active: true });
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== "LICENSE_INACTIVE") throw err;
    return res.json({ ...result, active: false, message: err.message, ...(err.details as object) });
  }
}));

licenseRouter.get("/licenses/requests", asyncHandler(async (req, res) => {
  const projectId = text(req.query.projectId, "El proyecto");
  return res.json({ requests: await store().listRequests({ projectId, requesterEmail: req.userEmail }) });
}));

licenseRouter.post("/licenses/requests", asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  const projectId = text(body.projectId, "El proyecto");
  const projectName = text(body.projectName, "El nombre del proyecto");
  const companyName = text(body.companyName, "La empresa");
  const { planCode, maxProjects } = parsePlan(body.planCode, body.requestedProjects);
  if (body.paymentMethod !== "WOMPI" && body.paymentMethod !== "MANUAL") {
    throw invalid("El método de pago debe ser WOMPI o MANUAL.");
  }
  const notes = body.notes ? text(body.notes, "La nota", 1000) : null;
  await assertProjectMember(req, projectId);

  const currentMax = await store().currentMaxProjects(projectId, planCode);
  if (currentMax !== null && maxProjects < currentMax) throw belowCurrentPlan(currentMax);

  const amountInCents = priceInCents(planCode, maxProjects);
  const paymentReference = `VBIM-${randomUUID()}`;
  // Built before saving, so a missing Wompi key does not leave a dead request.
  const simulated = env.demoMode && !isWompiConfigured();
  const checkoutUrl =
    body.paymentMethod === "WOMPI" && !simulated ? buildCheckoutUrl(paymentReference, amountInCents) : null;

  const request = await store().createRequest({
    projectId, projectName, companyName, requesterEmail: req.userEmail, planCode,
    requestedProjects: maxProjects, paymentMethod: body.paymentMethod, amountInCents, paymentReference, notes,
  });
  return res.status(201).json({ request, checkoutUrl });
}));

export const superAdminRouter = Router();
superAdminRouter.use(superAdminGuard);

superAdminRouter.get("/overview", asyncHandler(async (_req, res) => {
  const [licenses, projects, requests, masterToken] = await Promise.all([
    store().listLicenses(), store().listProjects(), store().listRequests(), store().masterToken(),
  ]);
  const active = licenses.filter((l) => l.status === "ACTIVA");
  return res.json({
    enabledProjects: projects.filter((p) => p.isActive && p.licenseStatus === "ACTIVA").length,
    companyPlans: active.filter((l) => l.planCode === "EMPRESA").length,
    projectPlans: active.filter((l) => l.planCode === "PROYECTO").length,
    pendingRequests: requests.filter((r) => r.status === "PENDIENTE").length,
    masterToken,
  });
}));

superAdminRouter.get("/requests", asyncHandler(async (_req, res) => {
  return res.json({ requests: await store().listRequests() });
}));
superAdminRouter.post("/requests/:id/approve", asyncHandler(async (req, res) => {
  return res.json({ request: await store().approveRequest(req.params.id, req.userEmail) });
}));
superAdminRouter.post("/requests/:id/reject", asyncHandler(async (req, res) => {
  const notes = req.body?.notes ? text(req.body.notes, "El motivo", 1000) : null;
  return res.json({ request: await store().rejectRequest(req.params.id, req.userEmail, notes) });
}));

superAdminRouter.get("/licenses", asyncHandler(async (_req, res) => {
  return res.json({ licenses: await store().listLicenses() });
}));
superAdminRouter.post("/licenses", asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  const license = await store().createLicense(
    {
      companyName: text(body.companyName, "La empresa"),
      contactEmail: email(body.contactEmail, "El correo de contacto"),
      ...parsePlan(body.planCode, body.maxProjects),
      expiresAt: body.expiresAt === undefined ? addMonths(new Date(), LICENSE_MONTHS) : futureDate(body.expiresAt),
    },
    req.userEmail
  );
  return res.status(201).json({ license });
}));
superAdminRouter.patch("/licenses/:id", asyncHandler(async (req, res) => {
  const { status, maxProjects, expiresAt } = req.body ?? {};
  const changes: LicenseChanges = {};
  if (status !== undefined) {
    if (status !== "ACTIVA" && status !== "SUSPENDIDA") throw invalid("El estado debe ser ACTIVA o SUSPENDIDA.");
    changes.status = status;
  }
  if (maxProjects !== undefined) changes.maxProjects = maxProjects;
  if (expiresAt !== undefined) changes.expiresAt = futureDate(expiresAt);
  if (Object.keys(changes).length === 0) throw invalid("No hay cambios para guardar.");
  return res.json({ license: await store().updateLicense(req.params.id, changes, req.userEmail) });
}));

superAdminRouter.get("/projects", asyncHandler(async (_req, res) => {
  return res.json({ projects: await store().listProjects() });
}));
superAdminRouter.post("/projects", asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  const project = await store().enableProject(
    {
      trimbleProjectId: text(body.trimbleProjectId, "El ID del proyecto"),
      projectName: text(body.projectName, "El nombre del proyecto"),
      licenseId: text(body.licenseId, "La licencia"),
      coordinatorEmail: body.coordinatorEmail ? email(body.coordinatorEmail, "El correo del coordinador") : undefined,
    },
    req.userEmail
  );
  return res.status(201).json({ project });
}));
superAdminRouter.patch("/projects/:id", asyncHandler(async (req, res) => {
  if (typeof req.body?.isActive !== "boolean") throw invalid("Debes indicar si el proyecto queda activo.");
  return res.json({ project: await store().setProjectActive(req.params.id, req.body.isActive, req.userEmail) });
}));
