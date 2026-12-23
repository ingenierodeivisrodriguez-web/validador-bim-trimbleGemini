import { useEffect, useId, useState } from "react";
import { useApp } from "../appContext";
import { getApiToken } from "../services/apiClient";
import { getApiHostFromLocation } from "../services/trimbleWorkspace";

const PAGE = 100;
const PARALLEL = 6;
/** Tope de lecturas, para que un proyecto enorme no deje el modal esperando. */
const MAX_FOLDERS = 500;

interface Item { id: string; name: string; type?: string }
interface FolderList {
  status: "loading" | "ready" | "error";
  paths: string[];
  /** false si faltó leer alguna: entonces no se puede afirmar que una ruta no existe. */
  complete: boolean;
  message?: string;
}

/** Rutas de las carpetas del proyecto ("/M3D/EST"), leídas con el permiso del propio usuario. */
async function readFolders(host: string, projectId: string, token: string, signal: AbortSignal): Promise<Omit<FolderList, "status">> {
  const get = async <T,>(path: string, range?: string): Promise<T> => {
    const res = await fetch(`${host}${path}`, { signal, headers: { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}) } });
    if (!res.ok) throw new Error(`Trimble Connect respondió ${res.status}.`);
    return res.json();
  };
  const children = async (folderId: string): Promise<Item[]> => {
    const items = new Map<string, Item>();
    for (let start = 0; ; start += PAGE) {
      const page = await get<Item[]>(`/folders/${encodeURIComponent(folderId)}/items`, `items=${start}-${start + PAGE - 1}`);
      const before = items.size;
      page.forEach((i) => items.set(i.id, i));
      // Stops too if the server ignored the range and sent everything again
      if (page.length !== PAGE || items.size === before) return [...items.values()].filter((i) => i.type === "FOLDER");
    }
  };

  const { rootId } = await get<{ rootId?: string }>(`/projects/${encodeURIComponent(projectId)}`);
  if (!rootId) throw new Error("Trimble Connect no entregó la carpeta raíz.");
  const paths: string[] = [];
  let complete = true;
  const pending = (await children(rootId)).map((f) => ({ id: f.id, path: `/${f.name}` }));
  while (pending.length > 0) {
    const batch = pending.splice(0, PARALLEL);
    paths.push(...batch.map((f) => f.path));
    if (paths.length >= MAX_FOLDERS) {
      complete = false;
      paths.push(...pending.map((f) => f.path));
      break;
    }
    const found = await Promise.all(batch.map((f) => children(f.id).catch((err) => {
      if (signal.aborted) throw err;
      complete = false; // One folder without permission must not hide the rest
      return [];
    })));
    found.forEach((list, i) => pending.push(...list.map((f) => ({ id: f.id, path: `${batch[i].path}/${f.name}` }))));
  }
  return { paths: paths.sort((a, b) => a.localeCompare(b, "es", { numeric: true })), complete };
}

/** Se llama una vez por modal: los dos selectores comparten la misma lista. */
export function useProjectFolders() {
  const { ctx, viewer } = useApp();
  const [list, setList] = useState<FolderList>({ status: "loading", paths: [], complete: false });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const token = getApiToken();
    if (!token) {
      setList({ status: "error", paths: [], complete: false, message: "Abre la extensión en Trimble Connect y acepta el permiso para ver las carpetas." });
      return;
    }
    const control = new AbortController();
    setList({ status: "loading", paths: [], complete: false });
    readFolders(getApiHostFromLocation(ctx.projectLocation), ctx.projectId, token, control.signal)
      .then((found) => !control.signal.aborted && setList({ status: "ready", ...found }))
      .catch(() => !control.signal.aborted && setList({ status: "error", paths: [], complete: false, message: "No se pudieron leer las carpetas de Trimble Connect." }));
    return () => control.abort();
  }, [ctx.projectId, ctx.projectLocation, viewer.hasToken, attempt]);

  return { ...list, retry: () => setAttempt((n) => n + 1) };
}

/** Elige una carpeta del proyecto. Escribir la ruta a mano es solo el respaldo si no hay lista. */
export function FolderSelect({ label, value, emptyLabel, folders, onChange }: {
  label: string;
  value: string;
  /** Texto de la opción vacía, cuando dejarla vacía es válido. */
  emptyLabel?: string;
  folders: ReturnType<typeof useProjectFolders>;
  onChange: (path: string) => void;
}) {
  const id = useId();
  const [manual, setManual] = useState(false);
  const { status, paths, complete, message, retry } = folders;
  const fallback = status === "error" || (status === "ready" && (paths.length === 0 || !complete));
  const typing = manual && fallback;
  const missing = status === "ready" && complete && value !== "" && !paths.includes(value);

  return (
    <div className="field">
      <label htmlFor={id} style={{ fontSize: 12.5, fontWeight: 600 }}>{label}</label>
      {typing ? (
        <input id={id} value={value} placeholder="/Carpeta/Subcarpeta" onChange={(e) => onChange(e.target.value)} />
      ) : (
        <select id={id} value={value} disabled={status === "loading"} title={value} onChange={(e) => onChange(e.target.value)}>
          {(emptyLabel || !value) && <option value="">{emptyLabel ?? "Elige una carpeta"}</option>}
          {value && !paths.includes(value) && <option value={value}>{value}</option>}
          {paths.map((path) => <option key={path} value={path}>{path}</option>)}
        </select>
      )}
      <small className="muted" role="status">
        {status === "loading" && "Cargando carpetas..."}
        {status === "error" && message}
        {status === "ready" && paths.length === 0 && "El proyecto no tiene carpetas. "}
        {status === "ready" && paths.length > 0 && !complete && "No se pudieron leer todas las carpetas."}
        {missing && <span style={{ color: "var(--warn)" }}>⚠ Carpeta no encontrada</span>}
      </small>
      {fallback && (
        <div className="row muted">
          <button type="button" className="link" onClick={() => setManual((m) => !m)}>{typing ? "Volver a la lista" : "Escribir la ruta"}</button>
          <button type="button" className="link" onClick={retry}>Reintentar</button>
        </div>
      )}
    </div>
  );
}
