import { useState } from "react";
import type { TrimbleProjectFile } from "../services/trimbleWorkspace";
import { formatDate, formatSize, visibleFiles } from "../services/view";

const MAX_ROWS = 200;

/** Una columna de archivos del proyecto con buscador. Lo marcado se ve siempre, aunque esté fuera de la carpeta. */
export function ProjectFilePicker({ title, noun, files, ids, max, folder, showAll, loading, onChange }: {
  title: string;
  noun: string;
  files: TrimbleProjectFile[];
  ids: string[];
  max: number;
  /** Carpeta configurada para la disciplina. */
  folder: string | null;
  showAll: boolean;
  loading: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [text, setText] = useState("");
  const visible = visibleFiles(files, { folder, showAll, ids, text });
  const empty = loading ? "Cargando archivos del proyecto..."
    : text.trim() ? "Ningún archivo coincide con la búsqueda."
    : showAll ? `El proyecto no tiene ${noun}.`
    : folder ? `No hay ${noun} en ${folder}. Activa "Mostrar todo el proyecto" para ver los demás.`
    : `La disciplina no tiene carpeta configurada. Activa "Mostrar todo el proyecto".`;
  return (
    <div className="stack tight" role="group" aria-label={title}>
      <h3>{title} <span className="muted">({ids.length} / máx. {max})</span></h3>
      <input type="search" aria-label={`Buscar en ${title}`} placeholder="Buscar por nombre o carpeta..." value={text} onChange={(e) => setText(e.target.value)} />
      <div className="file-list">
        {visible.length === 0 && <p className="muted">{empty}</p>}
        {visible.slice(0, MAX_ROWS).map((f) => {
          const checked = ids.includes(f.id);
          return (
            <label key={f.id} className={`file-row ${checked ? "checked" : ""}`}>
              <input type="checkbox" checked={checked} disabled={!checked && ids.length >= max}
                onChange={() => onChange(checked ? ids.filter((id) => id !== f.id) : [...ids, f.id])} />
              <span className="grow">{f.name} {f.folderPath && <span className="badge">{f.folderPath}</span>}</span>
              <span className="muted nowrap">
                {[f.size ? formatSize(f.size) : "", f.modifiedOn ? formatDate(f.modifiedOn) : ""].filter(Boolean).join(" · ")}
              </span>
            </label>
          );
        })}
        {visible.length > MAX_ROWS && <p className="muted">Se muestran {MAX_ROWS} de {visible.length}. Usa el buscador para encontrar los demás.</p>}
      </div>
    </div>
  );
}
