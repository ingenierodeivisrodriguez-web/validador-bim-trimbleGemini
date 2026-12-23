import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";

const CHECKOUT_URL = "https://checkout.wompi.co/p/";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export const isWompiConfigured = () =>
  Boolean(env.wompiPublicKey && env.wompiIntegritySecret && env.wompiEventsSecret);

const notConfigured = () =>
  new AppError(503, "WOMPI_NOT_CONFIGURED", "El pago en línea no está disponible. Usa el pago manual.");

/** Firma de integridad: referencia + monto + moneda + secreto. */
export function integritySignature(reference: string, amountInCents: number, currency: string, secret: string) {
  return sha256(`${reference}${amountInCents}${currency}${secret}`);
}

export function buildCheckoutUrl(reference: string, amountInCents: number): string {
  if (!isWompiConfigured()) throw notConfigured();
  const params: Record<string, string> = {
    "public-key": env.wompiPublicKey,
    currency: "COP",
    "amount-in-cents": String(amountInCents),
    reference,
    "signature:integrity": integritySignature(reference, amountInCents, "COP", env.wompiIntegritySecret),
  };
  if (env.wompiRedirectUrl) params["redirect-url"] = env.wompiRedirectUrl;
  // Wompi expects the literal ":" in signature:integrity
  const query = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
  return `${CHECKOUT_URL}?${query.join("&")}`;
}

export interface WompiTransaction {
  id: string;
  reference: string;
  status: string;
  amountInCents: number;
  currency: string;
}

const REQUIRED_SIGNED = ["transaction.id", "transaction.status", "transaction.amount_in_cents"];

/** Valida la firma del evento y devuelve la transacción, o null si el evento no es de pago. */
export function readWompiEvent(body: any): WompiTransaction | null {
  if (!env.wompiEventsSecret) throw notConfigured();
  const rejected = () => new AppError(401, "INVALID_SIGNATURE", "Firma del evento inválida.");

  const properties: unknown = body?.signature?.properties;
  const checksum: unknown = body?.signature?.checksum;
  if (!Array.isArray(properties) || typeof checksum !== "string") throw rejected();

  // Wompi lists the signed fields in each event, so they are read from it.
  const values = properties.map((path) =>
    String(path).split(".").reduce((node: any, key) => (node && Object.hasOwn(Object(node), key) ? node[key] : undefined), body.data)
  );
  const expected = Buffer.from(sha256(`${values.join("")}${body.timestamp}${env.wompiEventsSecret}`));
  const received = Buffer.from(checksum.toLowerCase());
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw rejected();

  if (body.event !== "transaction.updated") return null;
  if (!REQUIRED_SIGNED.every((path) => properties.includes(path))) throw rejected();
  const tx = body.data.transaction;
  return {
    id: String(tx.id),
    reference: String(tx.reference),
    status: String(tx.status),
    amountInCents: Number(tx.amount_in_cents),
    currency: String(tx.currency),
  };
}
