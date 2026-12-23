import { createHash } from "node:crypto";
import { AppError } from "../middleware/errorHandler";

const PROVIDER = "TRIMBLE_MASTER";
const TOKEN_URL = "https://id.trimble.com/oauth/token";
const EXPIRY_MARGIN_MS = 60_000;

export interface TokenDbClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
  release(): void;
}

export interface TokenManagerDeps {
  connect: () => Promise<TokenDbClient>;
  clientId: string;
  clientSecret: string;
  /** Refresh token from the environment: only used the first time, or when it is replaced. */
  seedRefreshToken: string;
  fetchFn?: typeof fetch;
  now?: () => number;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

/**
 * Trimble invalidates the refresh token each time it is used, so the new one is
 * stored in oauth_tokens. The row lock keeps two Vercel instances from spending
 * the same refresh token at once.
 */
export function createTokenManager(deps: TokenManagerDeps) {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;
  let cached: CachedToken | null = null;
  let inFlight: Promise<string> | null = null;

  const isFresh = (expiresAt: number) => expiresAt > now() + EXPIRY_MARGIN_MS;

  async function requestTokens(refreshToken: string) {
    let response: Response;
    try {
      response = await fetchFn(TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${deps.clientId}:${deps.clientSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new AppError(502, "TRIMBLE_UNAVAILABLE", "No se pudo contactar a Trimble Identity.");
    }

    // The response body is never logged or returned: it can contain tokens.
    if (!response.ok) {
      throw new AppError(
        502,
        "TRIMBLE_AUTH_FAILED",
        `Trimble Identity rechazó la Cuenta Técnica Maestra (HTTP ${response.status}).`
      );
    }
    const data = (await response.json().catch(() => null)) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    } | null;
    if (!data?.access_token || !Number.isFinite(data.expires_in)) {
      throw new AppError(502, "TRIMBLE_AUTH_FAILED", "Trimble Identity devolvió una respuesta incompleta.");
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresAt: now() + Number(data.expires_in) * 1000,
    };
  }

  async function loadOrRefresh(): Promise<string> {
    const fingerprint = createHash("sha256").update(deps.seedRefreshToken).digest("hex");
    const client = await deps.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO oauth_tokens (provider, refresh_token, seed_fingerprint)
         VALUES ($1, $2, $3) ON CONFLICT (provider) DO NOTHING`,
        [PROVIDER, deps.seedRefreshToken, fingerprint]
      );
      const { rows } = await client.query(
        `SELECT refresh_token, seed_fingerprint, access_token, access_token_expires_at
         FROM oauth_tokens WHERE provider = $1 FOR UPDATE`,
        [PROVIDER]
      );
      const row = rows[0];
      const seedReplaced = row.seed_fingerprint !== fingerprint;

      const storedExpiry = row.access_token_expires_at
        ? new Date(row.access_token_expires_at).getTime()
        : 0;
      // Another instance may have refreshed while this one waited for the lock.
      if (!seedReplaced && row.access_token && isFresh(storedExpiry)) {
        await client.query("COMMIT");
        cached = { token: row.access_token, expiresAt: storedExpiry };
        return row.access_token;
      }

      const tokens = await requestTokens(seedReplaced ? deps.seedRefreshToken : row.refresh_token);
      await client.query(
        `UPDATE oauth_tokens
         SET refresh_token = $2, seed_fingerprint = $3, access_token = $4,
             access_token_expires_at = $5, rotated_at = NOW(), updated_at = NOW()
         WHERE provider = $1`,
        [PROVIDER, tokens.refreshToken, fingerprint, tokens.accessToken, new Date(tokens.expiresAt).toISOString()]
      );
      await client.query("COMMIT");
      cached = { token: tokens.accessToken, expiresAt: tokens.expiresAt };
      return tokens.accessToken;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  return async function getAccessToken(): Promise<string> {
    if (cached && isFresh(cached.expiresAt)) return cached.token;
    inFlight ??= loadOrRefresh().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}
