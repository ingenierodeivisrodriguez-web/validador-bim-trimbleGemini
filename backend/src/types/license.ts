import { PlanCode } from "../services/licenseRules";
import { WompiTransaction } from "../services/wompiService";

export type RequestStatus = "PENDIENTE" | "APROBADA" | "RECHAZADA";
export type PaymentStatus = "SIN_PAGO" | "POR_VERIFICAR" | "PAGADO" | "FALLIDO";
export type PaymentMethod = "WOMPI" | "MANUAL";
export type LicenseStatus = "ACTIVA" | "SUSPENDIDA" | "VENCIDA";

export interface LicenseRequest {
  id: string;
  projectId: string;
  projectName: string;
  companyName: string;
  requesterEmail: string;
  planCode: PlanCode;
  requestedProjects: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  amountInCents: number;
  currency: "COP";
  status: RequestStatus;
  paymentReference: string;
  notes: string | null;
  reviewedBy: string | null;
  createdAt: string;
}

export interface CompanyLicense {
  id: string;
  companyName: string;
  contactEmail: string;
  planCode: PlanCode;
  maxProjects: number;
  usedProjects: number;
  status: LicenseStatus;
  startsAt: string;
  expiresAt: string;
}

export interface AuthorizedProject {
  id: string;
  trimbleProjectId: string;
  projectName: string;
  licenseId: string;
  companyName: string;
  planCode: PlanCode;
  licenseStatus: LicenseStatus;
  coordinatorEmail: string | null;
  userCount: number;
  isActive: boolean;
}

export interface MasterTokenStatus {
  connected: boolean;
  rotatedAt: string | null;
}

export type NewLicenseRequest = Pick<
  LicenseRequest,
  | "projectId" | "projectName" | "companyName" | "requesterEmail" | "planCode" | "requestedProjects"
  | "paymentMethod" | "amountInCents" | "paymentReference" | "notes"
>;
export type NewLicense = Pick<CompanyLicense, "companyName" | "contactEmail" | "planCode" | "maxProjects"> & {
  expiresAt: Date;
};
export interface LicenseChanges {
  status?: "ACTIVA" | "SUSPENDIDA";
  maxProjects?: number;
  expiresAt?: Date;
}
export interface NewProject {
  trimbleProjectId: string;
  projectName: string;
  licenseId: string;
  coordinatorEmail?: string;
}

/** Lo implementan la base de datos y los datos de ejemplo de DEMO_MODE. */
export interface LicenseStore {
  /** Cupo de la licencia que ya cubre el proyecto con ese mismo plan, si la hay. */
  currentMaxProjects(projectId: string, planCode: PlanCode): Promise<number | null>;
  createRequest(input: NewLicenseRequest): Promise<LicenseRequest>;
  listRequests(filter?: { projectId: string; requesterEmail: string }): Promise<LicenseRequest[]>;
  approveRequest(id: string, reviewer: string): Promise<LicenseRequest>;
  rejectRequest(id: string, reviewer: string, notes: string | null): Promise<LicenseRequest>;
  applyPayment(tx: WompiTransaction): Promise<void>;
  listLicenses(): Promise<CompanyLicense[]>;
  createLicense(input: NewLicense, actor: string): Promise<CompanyLicense>;
  updateLicense(id: string, changes: LicenseChanges, actor: string): Promise<CompanyLicense>;
  listProjects(): Promise<AuthorizedProject[]>;
  enableProject(input: NewProject, actor: string): Promise<AuthorizedProject>;
  setProjectActive(id: string, isActive: boolean, actor: string): Promise<AuthorizedProject>;
  masterToken(): Promise<MasterTokenStatus>;
}
