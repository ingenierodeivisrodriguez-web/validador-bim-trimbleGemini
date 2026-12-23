import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateProgress, evaluateGate } from "../src/services/progressService";
import { ChecklistItem, ProjectDiscipline } from "../src/types/validator";

const disc = (code: string, weight = 1, isCritical = false): ProjectDiscipline => ({ code, name: code, weight, isCritical });
let n = 0;
const item = (
  discipline: string, status: ChecklistItem["status"], weight = 1, validationScope?: ChecklistItem["validationScope"]
): ChecklistItem => ({
  id: `i${n++}`, discipline, status, weight, validationScope, title: "", description: "", sourceType: "MANUAL",
});

test("avance por disciplina, D, M y brecha", () => {
  const p = calculateProgress([disc("GEOTECNIA")], [
    item("GEOTECNIA", "CUMPLE", 3, "DISENO_PDF"),
    item("GEOTECNIA", "OBSERVACION", 1, "DISENO_PDF"),
    item("GEOTECNIA", "CUMPLE", 1, "MODELO_BIM"),
    item("GEOTECNIA", "PENDIENTE", 3, "MODELO_BIM"),
  ]);
  const [d] = p.disciplines;
  assert.deepEqual([d.percent, d.designPercent, d.modelPercent, d.gapPercent], [50, 75, 25, 50]);
  assert.deepEqual([p.globalPercent, p.designPercent, p.modelPercent, p.gapPercent], [50, 75, 25, 50]);
});

test("el global pondera por el peso de la disciplina, no por su número de ítems", () => {
  const p = calculateProgress([disc("A", 3), disc("B", 1)], [
    item("A", "CUMPLE"), item("B", "PENDIENTE"), item("B", "PENDIENTE"), item("B", "PENDIENTE"),
  ]);
  assert.equal(p.globalPercent, 75);
});

test("sin ítems no hay avance inventado; un ítem sin clasificar no cuenta en D ni en M", () => {
  const p = calculateProgress([disc("A"), disc("B")], [item("A", "CUMPLE")]);
  assert.equal(p.disciplines[1].percent, null);
  assert.deepEqual([p.globalPercent, p.designPercent, p.gapPercent], [100, null, null]);
  assert.equal(calculateProgress([], []).globalPercent, 0);
});

test("candado: global bajo, crítica baja, crítica sin ítems y no crítica baja", () => {
  const nine = Array.from({ length: 9 }, () => item("A", "CUMPLE"));
  const at90 = calculateProgress([disc("A", 1, true)], [...nine, item("A", "PENDIENTE")]);
  assert.equal(evaluateGate(at90, 90).blocked, false);
  assert.equal(evaluateGate(at90, 91).blocked, true);

  const criticalLow = calculateProgress([disc("A", 99), disc("B", 1, true)], [item("A", "CUMPLE"), item("B", "PENDIENTE")]);
  assert.equal(criticalLow.globalPercent, 99);
  assert.deepEqual(evaluateGate(criticalLow, 90).details.criticalDisciplines, [{ code: "B", name: "B", percent: 0 }]);

  const criticalEmpty = calculateProgress([disc("A"), disc("B", 1, true)], [item("A", "CUMPLE")]);
  assert.match(evaluateGate(criticalEmpty, 90).reason!, /B sin ítems/);

  const otherLow = calculateProgress([disc("A", 99, true), disc("B", 1)], [item("A", "CUMPLE"), item("B", "PENDIENTE")]);
  assert.equal(evaluateGate(otherLow, 90).blocked, false);
});
