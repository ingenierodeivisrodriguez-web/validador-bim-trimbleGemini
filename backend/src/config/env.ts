import dotenv from "dotenv";

dotenv.config();

export const env = {
  port: Number(process.env.PORT || 4000),
  demoMode: process.env.DEMO_MODE === "true",
  databaseUrl: process.env.DATABASE_URL || "",
  trimbleRegion: (process.env.TRIMBLE_REGION || "us") as "us" | "eu" | "ap",
  trimbleClientId: process.env.TRIMBLE_CLIENT_ID || "",
  trimbleClientSecret: process.env.TRIMBLE_CLIENT_SECRET || "",
  trimbleTechRefreshToken: process.env.TRIMBLE_TECH_ACCOUNT_REFRESH_TOKEN || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
};

export function validateLiveEnv(): string[] {
  if (env.demoMode) return [];
  const missing: string[] = [];
  if (!env.databaseUrl) missing.push("DATABASE_URL");
  if (!env.trimbleClientId) missing.push("TRIMBLE_CLIENT_ID");
  if (!env.trimbleClientSecret) missing.push("TRIMBLE_CLIENT_SECRET");
  if (!env.trimbleTechRefreshToken) missing.push("TRIMBLE_TECH_ACCOUNT_REFRESH_TOKEN");
  if (!env.geminiApiKey) missing.push("GEMINI_API_KEY");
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
