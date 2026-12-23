import { ChangeType, ModelProperty } from "../types/validator";
import { Bounds, ModelElement } from "./trimbleModels";

export interface DetectedChange {
  elementId: string;
  elementName: string;
  category: string;
  changeType: ChangeType;
  detailSummary: string;
  previousValue: string | null;
  newValue: string | null;
  properties: ModelProperty[];
}

const MAX_PROPERTIES = 80;
// Rounding differences between two exports of the same geometry
const TOLERANCE = 0.002;

const moved = (a: Bounds, b: Bounds) => a.some((value, i) => Math.abs(value - b[i]) > TOLERANCE);
const changed = (p: ModelProperty) => p.previous !== p.current;

/** Une las propiedades de las dos versiones, con las que cambiaron primero. */
function mergeProperties(previous?: ModelElement, current?: ModelElement): ModelProperty[] {
  const merged = new Map<string, ModelProperty>();
  const add = (element: ModelElement | undefined, side: "previous" | "current") => {
    for (const { group, name, value } of element?.properties ?? []) {
      const key = JSON.stringify([group, name]);
      const entry = merged.get(key) ?? { group, name, previous: null, current: null };
      entry[side] = value;
      merged.set(key, entry);
    }
  };
  add(previous, "previous");
  add(current, "current");
  const all = [...merged.values()];
  return [...all.filter(changed), ...all.filter((p) => !changed(p))].slice(0, MAX_PROPERTIES);
}

/**
 * Compara los elementos de dos versiones de un modelo por su id de origen. Los
 * que no traen id no se pueden emparejar y se ignoran.
 */
export function compareModelVersions(previous: ModelElement[], current: ModelElement[]): DetectedChange[] {
  const index = (elements: ModelElement[]) =>
    new Map(elements.filter((e) => e.elementId).map((e) => [e.elementId, e]));
  const before = index(previous);
  const after = index(current);
  const changes: DetectedChange[] = [];

  const push = (
    element: ModelElement, changeType: ChangeType, detailSummary: string, properties: ModelProperty[], main?: ModelProperty
  ) =>
    changes.push({
      elementId: element.elementId, elementName: element.name, category: element.category, changeType, detailSummary,
      previousValue: main?.previous ?? null, newValue: main?.current ?? null, properties,
    });

  for (const [id, element] of after) {
    const old = before.get(id);
    const properties = mergeProperties(old, element);
    if (!old) {
      push(element, "AGREGADO", `Elemento agregado (${element.category})`, properties);
      continue;
    }
    const main = properties.find(changed);
    if (moved(old.bounds, element.bounds)) push(element, "MODIFICADO", "Cambió su tamaño o ubicación", properties, main);
    else if (main) push(element, "PARAMETRO", `Cambio de parámetro (${main.name})`, properties, main);
  }
  for (const [id, element] of before) {
    if (!after.has(id)) push(element, "ELIMINADO", `Elemento eliminado (${element.category})`, mergeProperties(element));
  }
  return changes;
}
