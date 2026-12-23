import { useState } from "react";
import { useApp } from "../appContext";
import { api } from "../services/apiClient";
import type { ChecklistItem, DisciplineProgress, MilestoneItem, ValidationScope } from "../types";
import { Confirm, Field, Modal } from "./ui";

const isPercent = (n: number) => Number.isInteger(n) && n >= 1 && n <= 100;

export function MilestoneModal({ initial, onClose }: { initial: MilestoneItem | null; onClose: () => void }) {
  const { ctx, run, reload, busy, notify } = useApp();
  const [name, setName] = useState(initial?.name ?? "");
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? "");
  const [minimum, setMinimum] = useState(String(initial?.gateMinPercent ?? 90));
  const [deleting, setDeleting] = useState(false);
  const path = `/admin/${encodeURIComponent(ctx.projectId)}/milestones`;

  const save = async () => {
    const body = { name, dueDate, gateMinPercent: Number(minimum) };
    const ok = await run(async () => {
      await (initial ? api(`${path}/${initial.id}`, "PATCH", body) : api(path, "POST", body));
      await reload();
    });
    if (ok) { notify(`Hito ${name.trim()} guardado.`); onClose(); }
  };
  const remove = async () => {
    const ok = await run(async () => { await api(`${path}/${initial!.id}`, "DELETE"); await reload(); });
    if (ok) { notify(`Hito ${initial!.name} borrado.`); onClose(); }
  };

  if (deleting && initial) {
    return (
      <Confirm title={`Borrar ${initial.name}`} action="Borrar hito" onClose={() => setDeleting(false)} onConfirm={remove}>
        El hito desaparece de la línea de tiempo. No se puede deshacer.
      </Confirm>
    );
  }
  return (
    <Modal title={initial ? `Editar ${initial.name}` : "Nuevo hito"} onClose={onClose} footer={<>
      {initial && <button className="btn btn-danger" onClick={() => setDeleting(true)}>Borrar</button>}
      <button className="btn push" onClick={onClose}>Cancelar</button>
      <button className="btn btn-primary" disabled={busy || !name.trim() || !dueDate || !isPercent(Number(minimum))} onClick={save}>Guardar</button>
    </>}>
      <Field label="Nombre"><input value={name} maxLength={100} placeholder="Ej.: Diseño Básico" onChange={(e) => setName(e.target.value)} /></Field>
      <div className="grid-2">
        <Field label="Fecha límite" hint="Los hitos se ordenan por esta fecha">
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        <Field label="Avance mínimo (%)" hint="Se exige al global y a cada disciplina crítica">
          <input type="number" min={1} max={100} step={1} value={minimum} onChange={(e) => setMinimum(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

export function ChecklistItemModal({ initial, disciplines, defaultDiscipline, onClose }: {
  initial: ChecklistItem | null; disciplines: DisciplineProgress[]; defaultDiscipline: string | null; onClose: () => void;
}) {
  const { ctx, run, reload, busy, notify } = useApp();
  const [discipline, setDiscipline] = useState(initial?.discipline ?? defaultDiscipline ?? "");
  const [scope, setScope] = useState<ValidationScope | "">(initial?.validationScope ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [weight, setWeight] = useState(String(initial?.weight ?? 1));
  const [deleting, setDeleting] = useState(false);
  const path = `/admin/${encodeURIComponent(ctx.projectId)}/checklist`;
  // An older item may stay unclassified; a new one must say what it checks
  const ready = !busy && discipline && title.trim() && isPercent(Number(weight)) && (scope || initial);

  const save = async (another: boolean) => {
    const body = { discipline, title, description, weight: Number(weight), ...(scope ? { validationScope: scope } : {}) };
    const ok = await run(async () => {
      await (initial ? api(`${path}/${initial.id}`, "PATCH", body) : api(path, "POST", body));
      await reload();
    });
    if (!ok) return;
    notify(`Ítem "${title.trim()}" guardado.`);
    if (!another) return onClose();
    setTitle("");
    setDescription("");
  };
  const remove = async () => {
    const ok = await run(async () => { await api(`${path}/${initial!.id}`, "DELETE"); await reload(); });
    if (ok) { notify("Ítem borrado."); onClose(); }
  };

  if (deleting && initial) {
    return (
      <Confirm title="Borrar ítem" action="Borrar ítem" onClose={() => setDeleting(false)} onConfirm={remove}>
        "{initial.title}" deja de contar en el avance. No se puede deshacer.
        {initial.linkedTodoId && " Su To-Do sigue en Trimble Connect."}
      </Confirm>
    );
  }
  return (
    <Modal title={initial ? "Editar ítem" : "Nuevo ítem del checklist"} onClose={onClose} footer={<>
      {initial && <button className="btn btn-danger" onClick={() => setDeleting(true)}>Borrar</button>}
      <button className="btn push" onClick={onClose}>Cancelar</button>
      {!initial && <button className="btn" disabled={!ready} onClick={() => save(true)}>Guardar y agregar otro</button>}
      <button className="btn btn-primary" disabled={!ready} onClick={() => save(false)}>Guardar</button>
    </>}>
      <div className="grid-2">
        <Field label="Disciplina">
          <select value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
            <option value="" disabled>Elige una disciplina</option>
            {initial && !disciplines.some((d) => d.code === initial.discipline) && <option value={initial.discipline}>{initial.discipline}</option>}
            {disciplines.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Qué revisa" hint="Define si cuenta en el avance D o M">
          <select value={scope} onChange={(e) => setScope(e.target.value as ValidationScope)}>
            <option value="" disabled>{initial ? "Sin clasificar" : "Elige una opción"}</option>
            <option value="DISENO_PDF">Diseño en planos PDF (D)</option>
            <option value="MODELO_BIM">Modelo BIM (M)</option>
          </select>
        </Field>
      </div>
      <Field label="Título"><input value={title} maxLength={200} placeholder="Ej.: Memorias de cálculo firmadas" onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Descripción (opcional)"><textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field label="Peso (1 a 100)" hint="Un ítem de peso 3 cuenta el triple que uno de peso 1">
        <input type="number" min={1} max={100} step={1} value={weight} onChange={(e) => setWeight(e.target.value)} />
      </Field>
    </Modal>
  );
}
