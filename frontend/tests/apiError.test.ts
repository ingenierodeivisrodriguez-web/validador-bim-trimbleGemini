import assert from "node:assert/strict";
import { test } from "node:test";
import { readApiError } from "../src/services/apiError.ts";

test("lee el formato nuevo, el anterior y las respuestas sin error", () => {
  assert.equal(readApiError({ error: { code: "FORBIDDEN", message: "No autorizado" } }), "No autorizado");
  assert.equal(readApiError({ error: "Texto" }), "Texto");
  assert.equal(readApiError({ ok: true }), null);
  assert.equal(readApiError(null), null);
});
