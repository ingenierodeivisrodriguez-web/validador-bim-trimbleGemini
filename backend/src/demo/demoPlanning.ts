import { randomUUID } from "node:crypto";
import { itemNotFound, milestoneCompleted, milestoneNotFound } from "../services/planningRules";
import { PlanningStore } from "../types/planning";
import { demoChecklist, demoMilestones } from "./demoData";

/** Igual que en la base: orden por fecha y en curso el primero sin aprobar. */
export function syncDemoMilestones(): void {
  demoMilestones.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.order - b.order);
  const next = demoMilestones.find((m) => m.status !== "COMPLETADO");
  demoMilestones.forEach((m, i) => {
    m.order = i + 1;
    if (m.status !== "COMPLETADO") m.status = m === next ? "EN_CURSO" : "PENDIENTE";
  });
}

function editableMilestone(id: string) {
  const milestone = demoMilestones.find((m) => m.id === id);
  if (!milestone) throw milestoneNotFound();
  if (milestone.status === "COMPLETADO") throw milestoneCompleted();
  return milestone;
}

function findItem(id: string) {
  const item = demoChecklist.find((i) => i.id === id);
  if (!item) throw itemNotFound();
  return item;
}

/** Datos de ejemplo en memoria: se reinician con el servidor. */
export const demoPlanningStore: PlanningStore = {
  async createMilestone(_projectId, input) {
    const milestone = { ...input, id: randomUUID(), order: demoMilestones.length + 1, status: "PENDIENTE" as const };
    demoMilestones.push(milestone);
    syncDemoMilestones();
    return milestone;
  },
  async updateMilestone(_projectId, id, changes) {
    const milestone = Object.assign(editableMilestone(id), changes);
    syncDemoMilestones();
    return milestone;
  },
  async deleteMilestone(_projectId, id) {
    demoMilestones.splice(demoMilestones.indexOf(editableMilestone(id)), 1);
    syncDemoMilestones();
  },
  async createItem(_projectId, input) {
    const item = { ...input, id: randomUUID(), sourceType: "MANUAL" as const, status: "PENDIENTE" as const };
    demoChecklist.push(item);
    return item;
  },
  async updateItem(_projectId, id, changes) {
    return Object.assign(findItem(id), changes);
  },
  async deleteItem(_projectId, id) {
    demoChecklist.splice(demoChecklist.indexOf(findItem(id)), 1);
  },
};
