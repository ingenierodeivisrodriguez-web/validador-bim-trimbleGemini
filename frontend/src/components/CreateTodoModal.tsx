import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { api, ApiError } from "../services/apiClient";
import { captureViewerSnapshot } from "../services/trimbleWorkspace";
import { today } from "../services/view";
import type { AdminData, ChecklistItem, ProjectUser } from "../types";
import { Check, Field, Modal } from "./ui";

// The server takes up to 3 MB per image
const MAX_DATA_URL = 3.9 * 1024 * 1024;

/** Reduce a JPG de máximo 1600 px las capturas que no caben en el envío. */
async function fitSnapshot(dataUrl: string): Promise<string | null> {
  if (dataUrl.length <= MAX_DATA_URL && /^data:image\/(png|jpeg);/.test(dataUrl)) return dataUrl;
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const jpg = canvas.toDataURL("image/jpeg", 0.85);
  return jpg.length <= MAX_DATA_URL ? jpg : null;
}

export function CreateTodoModal({ item, pdfFileId, onClose }: { item: ChecklistItem; pdfFileId?: string; onClose: () => void }) {
  const { ctx, dashboard, run, busy, notify, reload, setError } = useApp();
  const [title, setTitle] = useState(item.title.replace(/^IA:\s*/, ""));
  const [description, setDescription] = useState(item.description);
  const [priority, setPriority] = useState("HIGH");
  const [assignee, setAssignee] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [linkChecklist, setLinkChecklist] = useState(true);
  const [attachEvidence, setAttachEvidence] = useState(true);
  const [users, setUsers] = useState<ProjectUser[]>([]);
  const [snapshot, setSnapshot] = useState<string | null | undefined>(undefined);
  const [replace, setReplace] = useState(false);

  useEffect(() => {
    let active = true;
    captureViewerSnapshot()
      .then((image) => (image ? fitSnapshot(image) : null))
      .catch(() => null)
      .then((image) => active && setSnapshot(image));
    api<AdminData>(`/admin/${encodeURIComponent(ctx.projectId)}`)
      .then((admin) => active && setUsers(admin.roles.filter((u) => u.is_active)))
      .catch(() => undefined); // Without the list, the To-Do can still go unassigned
    return () => { active = false; };
  }, []);

  const submit = async () => {
    let conflict = false;
    let summary = "";
    const ok = await run(async () => {
      try {
        const res = await api(`/checklist/${item.id}/todo`, "POST", {
          title, description, priority, linkChecklist, attachEvidence, replaceLink: replace,
          ...(assignee ? { assigneeEmail: assignee } : {}),
          ...(dueDate ? { dueDate } : {}),
          ...(attachEvidence && snapshot ? { snapshotDataUrl: snapshot } : {}),
          ...(attachEvidence && pdfFileId ? { pdfFileId } : {}),
        });
        summary = [res.simulated ? "To-Do simulado (modo demostración)." : "To-Do creado en Trimble Connect.", ...(res.evidence?.warnings ?? [])].join(" ");
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== "TODO_ALREADY_LINKED") throw err;
        conflict = true;
      }
    });
    if (conflict) return setReplace(true);
    if (!ok) return;
    notify(summary);
    onClose();
    await reload();
  };
  const discipline = dashboard?.disciplines.find((d) => d.code === item.discipline)?.name ?? item.discipline;

  return (
    <Modal
      title="Crear To-Do 3D en Trimble Connect" onClose={onClose}
      footer={<>
        <div className="stack tight">
          <Check label="Vincular al ítem del Checklist" checked={linkChecklist} onChange={(v) => { setLinkChecklist(v); setReplace(false); }} />
          <Check label="Adjuntar imagen de la evidencia" checked={attachEvidence} onChange={setAttachEvidence} />
        </div>
        <button className="btn push" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={busy || !title.trim() || !description.trim() || (attachEvidence && snapshot === undefined)} onClick={() => { setError(null); void submit(); }}>
          {busy ? "Creando…" : replace ? "Reemplazar y crear" : "Crear To-Do en Trimble"}
        </button>
      </>}
    >
      {replace && <div className="info-banner" role="alert">Este ítem ya tiene un To-Do vinculado. Si continúas, el nuevo reemplaza el vínculo; el anterior sigue en Trimble.</div>}
      {attachEvidence && (
        <div className="grid-2 evidence">
          <figure>
            {snapshot ? <img src={snapshot} alt="Vista 3D que se adjuntará" /> : <div className="muted">{snapshot === undefined ? "Tomando la vista 3D…" : "No hay una vista 3D para adjuntar"}</div>}
            <figcaption>Vista 3D</figcaption>
          </figure>
          <figure>
            <div className="muted">{item.evidencePdfName ?? "El ítem no cita un plano"}</div>
            <figcaption>Evidencia PDF{item.evidencePdfPage ? ` (pág. ${item.evidencePdfPage})` : ""}</figcaption>
          </figure>
        </div>
      )}
      <Field label="Título"><input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>
      <div className="grid-2">
        <Field label="Disciplina"><input value={discipline} readOnly /></Field>
        <Field label="Prioridad">
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="LOW">Baja</option><option value="NORMAL">Normal</option><option value="HIGH">Alta</option><option value="CRITICAL">Crítica</option>
          </select>
        </Field>
        <Field label="Asignado a">
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Sin responsable</option>
            {users.map((u) => <option key={u.id}>{u.user_email}</option>)}
          </select>
        </Field>
        <Field label="Fecha límite"><input type="date" min={today()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
      </div>
      {item.linkedElementId && <p className="muted">Elemento 3D vinculado: {item.linkedElementId}</p>}
      <Field label="Descripción"><textarea rows={3} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
    </Modal>
  );
}
