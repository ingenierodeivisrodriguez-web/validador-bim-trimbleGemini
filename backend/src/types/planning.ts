import { ChecklistItem, MilestoneItem } from "./validator";

export type MilestoneInput = Pick<MilestoneItem, "name" | "gateMinPercent" | "dueDate">;
export type StoredMilestone = Omit<MilestoneItem, "isGateLocked" | "lockReason">;
export type ChecklistInput =
  Pick<ChecklistItem, "discipline" | "title" | "description" | "weight"> & Required<Pick<ChecklistItem, "validationScope">>;

/** Lo implementan la base de datos y los datos de ejemplo de DEMO_MODE. */
export interface PlanningStore {
  createMilestone(projectId: string, input: MilestoneInput, actor: string): Promise<StoredMilestone>;
  updateMilestone(projectId: string, id: string, changes: Partial<MilestoneInput>, actor: string): Promise<StoredMilestone>;
  deleteMilestone(projectId: string, id: string, actor: string): Promise<void>;
  createItem(projectId: string, input: ChecklistInput, actor: string): Promise<ChecklistItem>;
  updateItem(projectId: string, id: string, changes: Partial<ChecklistInput>, actor: string): Promise<ChecklistItem>;
  deleteItem(projectId: string, id: string, actor: string): Promise<void>;
}
