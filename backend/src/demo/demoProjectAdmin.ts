import { randomUUID } from "node:crypto";
import {
  defaultFolders, disciplineExists, disciplineInUse, disciplineNotFound, lastCoordinator,
} from "../services/projectAdminRules";
import { AdminDiscipline, DisciplineChanges, ProjectAdminStore } from "../types/projectAdmin";
import { demoChecklist, demoDisciplines, demoFolderRules, demoRoles } from "./demoData";

function find(code: string) {
  const discipline = demoDisciplines.find((d) => d.code === code);
  if (!discipline) throw disciplineNotFound();
  return discipline;
}

function view(code: string): AdminDiscipline {
  const rule = demoFolderRules.find((r) => r.discipline === code);
  return {
    ...find(code),
    modelFolderPath: rule?.model_folder_path ?? null,
    docsFolderPath: rule?.docs_folder_path ?? null,
    aiEnabled: rule?.ai_enabled ?? false,
  };
}

function apply(code: string, changes: DisciplineChanges) {
  const d = find(code);
  d.name = changes.name ?? d.name;
  d.weight = changes.weight ?? d.weight;
  d.isCritical = changes.isCritical ?? d.isCritical;
  d.isActive = changes.isActive ?? d.isActive;
  const rule = demoFolderRules.find((r) => r.discipline === code);
  if (!rule) return;
  rule.model_folder_path = changes.modelFolderPath ?? rule.model_folder_path;
  rule.docs_folder_path = changes.docsFolderPath ?? rule.docs_folder_path;
  rule.ai_enabled = changes.aiEnabled ?? rule.ai_enabled;
}

/** Datos de ejemplo en memoria: se reinician con el servidor. */
export const demoProjectAdminStore: ProjectAdminStore = {
  async listDisciplines() {
    return demoDisciplines.map((d) => view(d.code));
  },
  async createDiscipline(_projectId, input) {
    const { code, name } = input;
    if (demoDisciplines.some((d) => d.code === code)) throw disciplineExists(code);
    const folders = defaultFolders(code);
    demoDisciplines.push({ code, name, weight: 1, isCritical: false, isActive: true });
    demoFolderRules.push({
      id: randomUUID(), discipline: code, model_folder_path: folders.model, docs_folder_path: folders.docs, ai_enabled: true,
    });
    apply(code, input);
    return view(code);
  },
  async updateDiscipline(_projectId, code, changes) {
    apply(code, changes);
    return view(code);
  },
  async deleteDiscipline(_projectId, code) {
    const index = demoDisciplines.indexOf(find(code));
    const items = demoChecklist.filter((i) => i.discipline === code).length;
    if (items > 0) throw disciplineInUse(items);
    demoDisciplines.splice(index, 1);
    demoFolderRules.splice(demoFolderRules.findIndex((r) => r.discipline === code), 1);
    for (const role of demoRoles) role.allowed_disciplines = role.allowed_disciplines.filter((c) => c !== code);
  },
  async listRoles() {
    return demoRoles;
  },
  async listFolderRules() {
    return demoFolderRules;
  },
  async saveRole(_projectId, email, role) {
    const current = demoRoles.find((r) => r.user_email === email);
    const coordinators = demoRoles.filter((r) => r.role_code === "COORDINADOR_BIM" && r.is_active);
    const staysCoordinator = role.role_code === "COORDINADOR_BIM" && role.is_active;
    if (!staysCoordinator && coordinators.length === 1 && coordinators[0] === current) throw lastCoordinator();
    if (current) return Object.assign(current, role);
    const saved = { id: randomUUID(), user_email: email, ...role };
    demoRoles.push(saved);
    return saved;
  },
};
