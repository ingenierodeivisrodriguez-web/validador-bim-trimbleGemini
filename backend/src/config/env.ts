import dotenv from "dotenv";

dotenv.config();

/** Regiones de Trimble Connect; la primera atiende lo que no depende de región. */
export const TRIMBLE_API_HOSTS = [
  "https://app.connect.trimble.com/tc/api/2.0",
  "https://app21.connect.trimble.com/tc/api/2.0",
  "https://app31.connect.trimble.com/tc/api/2.0",
];

export const env = {
  port: Number(process.env.PORT || 4000),
  demoMode: process.env.DEMO_MODE === "true",
  databaseUrl: process.env.DATABASE_URL || "",
  trimbleRegion: (process.env.TRIMBLE_REGION || "us") as "us" | "eu" | "ap",
  trimbleClientId: process.env.TRIMBLE_CLIENT_ID || "",
  trimbleClientSecret: process.env.TRIMBLE_CLIENT_SECRET || "",
  trimbleTechRefreshToken: process.env.TRIMBLE_TECH_ACCOUNT_REFRESH_TOKEN || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  // Google's replacement for gemini-2.5-flash, shut down on 2026-12-01
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  superAdminEmails: (process.env.SUPER_ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  gmailUser: (process.env.GMAIL_USER || "").trim(),
  // Google shows it in groups of four letters
  gmailAppPassword: (process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g, ""),
  cronSecret: process.env.CRON_SECRET || "",
  wompiPublicKey: process.env.WOMPI_PUBLIC_KEY || "",
  wompiIntegritySecret: process.env.WOMPI_INTEGRITY_SECRET || "",
  wompiEventsSecret: process.env.WOMPI_EVENTS_SECRET || "",
  wompiRedirectUrl: process.env.WOMPI_REDIRECT_URL || "",
  // In demo mode the prices are examples; in production they must be set.
  priceProyectoCop: Number(process.env.LICENSE_PRICE_PROYECTO_COP || (process.env.DEMO_MODE === "true" ? 5_000_000 : 0)),
  priceEmpresaPerProjectCop: Number(
    process.env.LICENSE_PRICE_EMPRESA_PER_PROJECT_COP || (process.env.DEMO_MODE === "true" ? 4_000_000 : 0)
  ),
};

export function validateLiveEnv(): string[] {
  if (env.demoMode) return [];
  const missing: string[] = [];
  if (!env.databaseUrl) missing.push("DATABASE_URL");
  if (!env.trimbleClientId) missing.push("TRIMBLE_CLIENT_ID");
  if (!env.trimbleClientSecret) missing.push("TRIMBLE_CLIENT_SECRET");
  if (!env.trimbleTechRefreshToken) missing.push("TRIMBLE_TECH_ACCOUNT_REFRESH_TOKEN");
  if (!env.geminiApiKey) missing.push("GEMINI_API_KEY");
  if (env.superAdminEmails.length === 0) missing.push("SUPER_ADMIN_EMAILS");
  return missing;
}

export function getTrimbleApiBaseUrl(): string {
  switch (env.trimbleRegion) {
    case "eu":
      return "https://app21.connect.trimble.com/tc/api/2.0";
    case "ap":
      return "https://app31.connect.trimble.com/tc/api/2.0";
    default:
      return "https://app.connect.trimble.com/tc/api/2.0";
  }
}
