import { randomUUID } from "node:crypto";
import { AppError } from "../middleware/errorHandler";
import { addMonths, LICENSE_MONTHS, parsePlan, quotaExceeded } from "../services/licenseRules";
import { AuthorizedProject, CompanyLicense, LicenseRequest, LicenseStore } from "../types/license";

type StoredLicense = Omit<CompanyLicense, "usedProjects">;
type StoredProject = Omit<AuthorizedProject, "companyName" | "planCode" | "licenseStatus">;

const license = (
  id: string, companyName: string, contactEmail: string, planCode: "PROYECTO" | "EMPRESA",
  maxProjects: number, expiresAt: string, status: StoredLicense["status"] = "ACTIVA"
): StoredLicense => ({
  id, companyName, contactEmail, planCode, maxProjects, status, startsAt: "2026-12-14T00:00:00.000Z", expiresAt,
});
const project = (
  id: string, trimbleProjectId: string, projectName: string, licenseId: string,
  coordinatorEmail: string | null, userCount: number, isActive = true
): StoredProject => ({ id, trimbleProjectId, projectName, licenseId, coordinatorEmail, userCount, isActive });
const request = (
  id: string, projectId: string, projectName: string, companyName: string, requesterEmail: string,
  requestedProjects: number, amountCop: number, rest: Pick<LicenseRequest, "status" | "paymentStatus" | "paymentMethod" | "createdAt">
): LicenseRequest => ({
  id, projectId, projectName, companyName, requesterEmail, requestedProjects,
  planCode: requestedProjects === 1 ? "PROYECTO" : "EMPRESA", amountInCents: amountCop * 100, currency: "COP",
  paymentReference: `VBIM-DEMO-${id}`, notes: null, reviewedBy: null, ...rest,
});

const licenses: StoredLicense[] = [
  license("lic-1", "Selvia Inmobiliaria", "coord@selvia.co", "EMPRESA", 5, "2027-12-14T00:00:00.000Z"),
  license("lic-2", "Constructora Demo", "bim@demo.co", "PROYECTO", 1, "2027-06-30T00:00:00.000Z"),
  license("lic-3", "Grupo Andino", "admin@andino.co", "EMPRESA", 10, "2027-12-17T00:00:00.000Z", "SUSPENDIDA"),
];
const projects: StoredProject[] = [
  project("prj-1", "SLV-302", "Torre Selvia", "lic-1", "coord@selvia.co", 18),
  project("prj-2", "SLV-305", "Parque Selvia", "lic-1", "coord@selvia.co", 9),
  project("prj-3", "LAB-001", "Laboratorio", "lic-2", "bim@demo.co", 12),
  project("prj-4", "EDC-106", "Edificio Central", "lic-3", null, 0, false),
];
const requests: LicenseRequest[] = [
  request("sol-3", "EDC-106", "Edificio Central", "Grupo Andino", "admin@andino.co", 10, 40_000_000, { status: "PENDIENTE", paymentStatus: "SIN_PAGO", paymentMethod: "WOMPI", createdAt: "2026-12-17T15:00:00.000Z" }),
  request("sol-2", "CLN-410", "Clínica Norte", "Consorcio Norte", "bim@norte.co", 1, 5_000_000, { status: "PENDIENTE", paymentStatus: "POR_VERIFICAR", paymentMethod: "MANUAL", createdAt: "2026-12-17T14:00:00.000Z" }),
  request("sol-1", "SLV-302", "Torre Selvia", "Selvia Inmobiliaria", "coord@selvia.co", 5, 20_000_000, { status: "APROBADA", paymentStatus: "PAGADO", paymentMethod: "WOMPI", createdAt: "2026-12-14T14:00:00.000Z" }),
];

const used = (licenseId: string) => projects.filter((p) => p.licenseId === licenseId && p.isActive).length;
function find<T extends { id: string }>(list: T[], id: string): T {
  const found = list.find((x) => x.id === id);
  if (!found) throw new AppError(404, "NOT_FOUND", "Registro no encontrado.");
  return found;
}
const viewLicense = (l: StoredLicense): CompanyLicense => ({ ...l, usedProjects: used(l.id) });
const viewProject = (p: StoredProject): AuthorizedProject => {
  const l = find(licenses, p.licenseId);
  return { ...p, companyName: l.companyName, planCode: l.planCode, licenseStatus: l.status };
};
function assertQuota(licenseId: string) {
  const l = find(licenses, licenseId);
  if (used(l.id) >= l.maxProjects) throw quotaExceeded(used(l.id), l.maxProjects);
}

/** Datos de ejemplo en memoria: se reinician con el servidor. */
export const demoLicenseStore: LicenseStore = {
  async currentMaxProjects(projectId, planCode) {
    const p = projects.find((x) => x.trimbleProjectId === projectId);
    const l = p && find(licenses, p.licenseId);
    return l?.planCode === planCode ? l.maxProjects : null;
  },
  async createRequest(input) {
    const created: LicenseRequest = {
      ...input, id: randomUUID(), currency: "COP", status: "PENDIENTE", reviewedBy: null,
      paymentStatus: input.paymentMethod === "MANUAL" ? "POR_VERIFICAR" : "SIN_PAGO", createdAt: new Date().toISOString(),
    };
    requests.unshift(created);
    return created;
  },
  async listRequests(filter) {
    return filter
      ? requests.filter((r) => r.projectId === filter.projectId && r.requesterEmail === filter.requesterEmail)
      : requests;
  },
  async approveRequest(id, reviewer) {
    const r = find(requests, id);
    if (r.status === "APROBADA") return r;
    const existing = projects.find((p) => p.trimbleProjectId === r.projectId);
    const l = license(randomUUID(), r.companyName, r.requesterEmail, r.planCode, r.requestedProjects, addMonths(new Date(), LICENSE_MONTHS).toISOString());
    licenses.push(l);
    if (existing) existing.licenseId = l.id;
    else projects.push(project(randomUUID(), r.projectId, r.projectName, l.id, r.requesterEmail, 1));
    return Object.assign(r, { status: "APROBADA", paymentStatus: "PAGADO", reviewedBy: reviewer });
  },
  async rejectRequest(id, reviewer, notes) {
    const r = find(requests, id);
    if (r.status === "APROBADA") throw new AppError(409, "REQUEST_ALREADY_APPROVED", "La solicitud ya fue aprobada.");
    return Object.assign(r, { status: "RECHAZADA", reviewedBy: reviewer, notes: notes ?? r.notes });
  },
  async applyPayment() {
    // Demo mode never charges, so there is no payment to apply.
  },
  async listLicenses() {
    return licenses.map(viewLicense);
  },
  async createLicense(input) {
    const l = license(randomUUID(), input.companyName, input.contactEmail, input.planCode, input.maxProjects, input.expiresAt.toISOString());
    licenses.push(l);
    return viewLicense(l);
  },
  async updateLicense(id, changes) {
    const l = find(licenses, id);
    if (changes.maxProjects !== undefined) {
      parsePlan(l.planCode, changes.maxProjects);
      if (changes.maxProjects < used(id)) throw quotaExceeded(used(id), changes.maxProjects);
      l.maxProjects = changes.maxProjects;
    }
    if (changes.status) l.status = changes.status;
    if (changes.expiresAt) l.expiresAt = changes.expiresAt.toISOString();
    return viewLicense(l);
  },
  async listProjects() {
    return projects.map(viewProject);
  },
  async enableProject(input) {
    assertQuota(input.licenseId);
    if (projects.some((p) => p.trimbleProjectId === input.trimbleProjectId)) {
      throw new AppError(409, "PROJECT_ALREADY_AUTHORIZED", "Este proyecto ya está registrado.");
    }
    const p = project(randomUUID(), input.trimbleProjectId, input.projectName, input.licenseId, input.coordinatorEmail ?? null, input.coordinatorEmail ? 1 : 0);
    projects.push(p);
    return viewProject(p);
  },
  async setProjectActive(id, isActive) {
    const p = find(projects, id);
    if (isActive && !p.isActive) assertQuota(p.licenseId);
    p.isActive = isActive;
    return viewProject(p);
  },
  async masterToken() {
    return { connected: true, rotatedAt: new Date().toISOString() };
  },
};
