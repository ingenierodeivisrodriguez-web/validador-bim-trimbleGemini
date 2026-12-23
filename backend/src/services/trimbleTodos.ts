import { AppError } from "../middleware/errorHandler";
import { TrimbleClient, trimbleRequest } from "./trimbleFiles";

export const TODO_PRIORITIES = ["LOW", "NORMAL", "HIGH", "CRITICAL"] as const;
export type TodoPriority = (typeof TODO_PRIORITIES)[number];

export interface NewTodo {
  projectId: string;
  title: string;
  description: string;
  priority: TodoPriority;
  /** YYYY-MM-DD */
  dueDate?: string;
  assigneeId?: string;
}

const PAGE = 100;

/** Miembros del proyecto en Trimble: correo en minúsculas -> id. */
export async function listProjectUsers(client: TrimbleClient, projectId: string): Promise<Map<string, string>> {
  const members = new Map<string, string>();
  for (let start = 0; ; start += PAGE) {
    const users = await trimbleRequest<Array<{ id: string; email?: string; status?: string }>>(
      client, "GET", `/projects/${encodeURIComponent(projectId)}/users`, undefined,
      { Range: `items=${start}-${start + PAGE - 1}` }
    );
    for (const user of users ?? []) {
      if (user.email && user.status !== "REMOVED") members.set(user.email.toLowerCase(), user.id);
    }
    if (!users || users.length < PAGE) return members;
  }
}

export async function createTodo(client: TrimbleClient, todo: NewTodo): Promise<string> {
  const created = await trimbleRequest<{ id?: string }>(client, "POST", "/todos", {
    projectId: todo.projectId,
    title: todo.title,
    description: todo.description,
    type: "Issue",
    priority: todo.priority,
    ...(todo.dueDate ? { dueDate: `${todo.dueDate}T17:00:00+0000` } : {}),
    ...(todo.assigneeId ? { assignees: [{ id: todo.assigneeId, type: "USER" }] } : {}),
  });
  if (!created?.id) throw new AppError(502, "TRIMBLE_ERROR", "Trimble Connect no devolvió el To-Do creado.");
  return created.id;
}

/** El cuerpo es la lista directa: { attachments: [...] } responde INVALID_JSON. */
export async function attachFileToTodo(client: TrimbleClient, todoId: string, fileId: string): Promise<void> {
  const attached = await trimbleRequest(client, "POST", `/todos/${encodeURIComponent(todoId)}/attachments`, [
    { id: fileId, type: "FILE" },
  ]);
  if (attached === null) throw new AppError(502, "TRIMBLE_ERROR", "Trimble Connect no confirmó el adjunto.");
}
