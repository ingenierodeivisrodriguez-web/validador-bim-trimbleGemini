import assert from "node:assert/strict";
import { test } from "node:test";
import { ifcGuidToUuid } from "../src/services/ifcGuid.ts";
import {
  daysUntil, disciplinesAtRisk, formatCop, formatDate, formatPoints, formatSize, licenseState, priorityDisciplines, visibleFiles,
} from "../src/services/view.ts";

const d = (code: string, percent: number | null, isCritical = false) => ({
  code, name: code, isCritical, percent, designPercent: null, modelPercent: null, gapPercent: null,
});
const m = (name: string, order: number, status: any, gateMinPercent: number) => ({
  id: name, name, order, status, gateMinPercent, dueDate: "2027-01-30", isGateLocked: false,
});

test("las 4 prioritarias son las críticas más atrasadas y luego las de menor avance", () => {
  const codes = (list: any[]) => priorityDisciplines(list).map((x) => x.code);
  assert.deepEqual(codes([d("A", 90, true), d("B", 10), d("C", 50, true), d("D", 5), d("E", 99)]), ["C", "A", "D", "B"]);
  assert.deepEqual(codes([1, 2, 3, 4, 5].map((n) => d(`C${n}`, 100 - n, true))), ["C5", "C4", "C3", "C2"]);
});

test("agrupa las disciplinas bajo el mínimo del hito en curso", () => {
  const risk = disciplinesAtRisk([d("A", 95), d("B", 89), d("SIN", null)], [m("Final", 3, "PENDIENTE", 100), m("Ante", 1, "COMPLETADO", 100), m("Básico", 2, "EN_CURSO", 90)])!;
  assert.equal(risk.milestone.name, "Básico");
  assert.deepEqual(risk.atRisk.map((x) => x.code), ["SIN", "B"]);
  assert.equal(disciplinesAtRisk([], [m("Ante", 1, "COMPLETADO", 100)]), null);
});

test("fechas, puntos, pesos y licencias", () => {
  assert.equal(formatDate("2026-12-15"), "15-12-2026");
  assert.equal(formatDate("2026-12-15T03:00:00.000Z"), "14-12-2026");
  assert.equal(daysUntil("2027-01-30", "2026-12-15"), 46);
  assert.deepEqual([formatPoints(9), formatPoints(-2), formatPoints(null)], ["+9 pts", "-2 pts", "–"]);
  assert.equal(formatCop(500_000_000), "$5.000.000 COP");
  assert.equal(licenseState({ status: "ACTIVA", expiresAt: "2026-01-01T00:00:00Z" }, Date.parse("2026-12-01")), "VENCIDA");
});

test("convierte el GUID de IFC al formato del visor", () => {
  assert.equal(ifcGuidToUuid("0000000000000000000001"), "00000000-0000-0000-0000-000000000001");
  assert.equal(ifcGuidToUuid("3$$$$$$$$$$$$$$$$$$$$$"), "ffffffff-ffff-ffff-ffff-ffffffffffff");
  assert.equal(ifcGuidToUuid("#401292"), null);
});

test("archivos: filtra por carpeta y búsqueda sin ocultar lo marcado", () => {
  const files = [["1", "ARQ.rvt", "/M3D/ARQ"], ["2", "Núcleo.ifc", "/M3D/ARQ/Torre 1"], ["3", "ARQ2.rvt", "/M3D/ARQ2"], ["4", "EST.rvt", "/M3D/EST"]]
    .map(([id, name, folderPath]) => ({ id, name, folderPath }));
  const ids = (options: object) => visibleFiles(files, { folder: "/M3D/ARQ", showAll: false, ids: [], text: "", ...options }).map((f) => f.id);
  assert.deepEqual(ids({}), ["1", "2"]);
  assert.deepEqual(ids({ ids: ["4"] }), ["1", "2", "4"]);
  assert.deepEqual(ids({ showAll: true }), ["1", "2", "3", "4"]);
  assert.deepEqual(ids({ showAll: true, text: "nucleo torre" }), ["2"]);
  assert.deepEqual(ids({ folder: null }), []);
  assert.deepEqual([formatSize(4_404_019), formatSize(900)], ["4,2 MB", "1 KB"]);
});
