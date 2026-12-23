import { ProjectDiscipline, ProjectUserRole, UserRole } from "./validator";

export interface FolderRule {
  id: string;
  discipline: string;
  model_folder_path: string;
  docs_folder_path: string;
  ai_enabled: boolean;
}

/** Disciplina con sus carpetas de Trimble, como la ve el Coordinador BIM. */
export interface AdminDiscipline extends ProjectDiscipline {
  isActive: boolean;
  modelFolderPath: string | null;
  docsFolderPath: string | null;
  aiEnabled: boolean;
}

export type DisciplineChanges = Partial<Omit<AdminDiscipline, "code">>;
export type NewDiscipline = Pick<ProjectDiscipline, "code" | "name"> & DisciplineChanges;

export interface RoleChanges {
  role_code?: UserRole;
  allowed_disciplines?: string[];
  is_active?: boolean;
}

/** Lo implementan la base de datos y los datos de ejemplo de DEMO_MODE. */
export interface ProjectAdminStore {
  listDisciplines(projectId: string): Promise<AdminDiscipline[]>;
  createDiscipline(projectId: string, input: NewDiscipline, actor: string): Promise<AdminDiscipline>;
  updateDiscipline(projectId: string, code: string, changes: DisciplineChanges, actor: string): Promise<AdminDiscipline>;
  deleteDiscipline(projectId: string, code: string, actor: string): Promise<void>;
  listRoles(projectId: string): Promise<ProjectUserRole[]>;
  listFolderRules(projectId: string): Promise<FolderRule[]>;
  /** Crea el rol del correo o reemplaza el que tenía. */
  saveRole(projectId: string, email: string, role: Required<RoleChanges>, actor: string): Promise<ProjectUserRole>;
}
