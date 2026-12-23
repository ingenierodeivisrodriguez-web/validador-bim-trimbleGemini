import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths } from "../src/services/licenseRules";
import { integritySignature } from "../src/services/wompiService";

test("12 meses exactos, también desde el 29 de febrero y fin de mes", () => {
  const plus = (from: string, months: number) => addMonths(new Date(`${from}T10:00:00Z`), months).toISOString().slice(0, 10);
  assert.equal(plus("2026-12-14", 12), "2027-12-14");
  assert.equal(plus("2028-02-29", 12), "2029-02-28");
  assert.equal(plus("2027-01-31", 1), "2027-02-28");
});

test("la firma de integridad es SHA-256 de referencia + monto + moneda + secreto", () => {
  // sha256("ABC123100COPsecreto"), calculado aparte con Python
  assert.equal(integritySignature("ABC123", 100, "COP", "secreto"), "b7c17eddbfadc4bd3ca2f21a53ea6e9030be9053f7e40f38fd578b9055e9d17f");
});
