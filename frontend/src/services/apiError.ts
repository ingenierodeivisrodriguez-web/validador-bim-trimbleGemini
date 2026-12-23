/** Lee el mensaje de `{ error: { code, message } }`; acepta también el formato anterior. */
export function readApiError(body: unknown): string | null {
  const error = (body as { error?: unknown } | null)?.error;
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : null;
}
