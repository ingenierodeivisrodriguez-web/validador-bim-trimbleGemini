import { ModelChangeItem } from "../types/validator";

export interface ModelElementSnapshot {
  elementId: string;
  elementName: string;
  category: string;
  geometryHash: string;
  parameters: Record<string, string | number>;
}

/**
 * Compara la lista de elementos entre dos versiones de un modelo BIM (Rev A vs Rev B)
 * detectando elementos agregados, eliminados, modificados geométricamente o con cambios de parámetros.
 */
export function compareModelSnapshots(
  prevElements: ModelElementSnapshot[],
  nextElements: ModelElementSnapshot[]
): ModelChangeItem[] {
  const prevMap = new Map(prevElements.map((e) => [e.elementId, e]));
  const nextMap = new Map(nextElements.map((e) => [e.elementId, e]));
  const changes: ModelChangeItem[] = [];

  for (const nextEl of nextElements) {
    const prevEl = prevMap.get(nextEl.elementId);
    if (!prevEl) {
      changes.push({
        id: `chg-add-${nextEl.elementId}`,
        elementId: nextEl.elementId,
        elementName: nextEl.elementName,
        category: nextEl.category,
        changeType: "AGREGADO",
        detailSummary: `Elemento agregado en la nueva versión (${nextEl.category})`,
        revalidated: false,
      });
      continue;
    }

    if (prevEl.geometryHash !== nextEl.geometryHash) {
      changes.push({
        id: `chg-geo-${nextEl.elementId}`,
        elementId: nextEl.elementId,
        elementName: nextEl.elementName,
        category: nextEl.category,
        changeType: "MODIFICADO",
        detailSummary: "Geometría o ubicación modificada",
        previousValue: `Hash ${prevEl.geometryHash.slice(0, 6)}`,
        newValue: `Hash ${nextEl.geometryHash.slice(0, 6)}`,
        revalidated: false,
      });
      continue;
    }

    const changedParams: string[] = [];
    const allKeys = new Set([
      ...Object.keys(prevEl.parameters),
      ...Object.keys(nextEl.parameters),
    ]);

    for (const key of allKeys) {
      if (prevEl.parameters[key] !== nextEl.parameters[key]) {
        changedParams.push(
          `${key}: ${prevEl.parameters[key] ?? "N/A"} → ${nextEl.parameters[key] ?? "N/A"}`
        );
      }
    }

    if (changedParams.length > 0) {
      changes.push({
        id: `chg-par-${nextEl.elementId}`,
        elementId: nextEl.elementId,
        elementName: nextEl.elementName,
        category: nextEl.category,
        changeType: "PARAMETRO",
        detailSummary: `Cambio de parámetro (${changedParams[0]})`,
        previousValue: changedParams.join(" | "),
        newValue: "Actualizado",
        revalidated: false,
      });
    }
  }

  for (const prevEl of prevElements) {
    if (!nextMap.has(prevEl.elementId)) {
      changes.push({
        id: `chg-del-${prevEl.elementId}`,
        elementId: prevEl.elementId,
        elementName: prevEl.elementName,
        category: prevEl.category,
        changeType: "ELIMINADO",
        detailSummary: "Elemento eliminado en la nueva versión",
        revalidated: false,
      });
    }
  }

  return changes;
}
