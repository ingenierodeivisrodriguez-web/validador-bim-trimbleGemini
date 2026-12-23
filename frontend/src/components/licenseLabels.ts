import type { LicenseRequest } from "../types";
import type { Tone } from "./ui";

type Label = { text: string; tone: Tone };
export const REQUEST_LABELS: Record<LicenseRequest["status"], Label> = {
  PENDIENTE: { text: "Pendiente", tone: "warn" }, APROBADA: { text: "Aprobada", tone: "ok" }, RECHAZADA: { text: "Rechazada", tone: "bad" },
};
export const PAYMENT_LABELS: Record<LicenseRequest["paymentStatus"], Label> = {
  SIN_PAGO: { text: "Sin pago", tone: "neutral" }, POR_VERIFICAR: { text: "Por verificar", tone: "warn" },
  PAGADO: { text: "Pagado", tone: "ok" }, FALLIDO: { text: "Pago fallido", tone: "bad" },
};
