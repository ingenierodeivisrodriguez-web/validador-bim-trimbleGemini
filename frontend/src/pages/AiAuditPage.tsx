import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { PdfPanel } from "../components/PdfPanel";
import { Badge, Card, Check, PageHeader } from "../components/ui";
import { Viewer3D } from "../components/Viewer3D";
import { api } from "../services/apiClient";
import { zoomToElement } from "../services/trimbleWorkspace";
import { plural } from "../services/view";
import type { ChecklistItem, FileRef } from "../types";

const MAX_MODELS = 5;
const MAX_PDFS = 10;
type Finding = { key: string; item: ChecklistItem; saved: boolean };

function FileSelect({ label, files, ids, onChange }: { label: string; files: FileRef[]; ids: string[]; onChange: (ids: string[]) => void }) {
  return (
    <select aria-label={label} value={ids.length > 1 ? "varios" : ids[0] ?? ""} onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}>
      <option value="">Toda la carpeta ({files.length})</option>
      {ids.length > 1 && <option value="varios" disabled>{ids.length} elegidos</option>}
      {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
    </select>
  );
}

export function AiAuditPage({ initial }: { initial?: ChecklistItem }) {
  const { ctx, dashboard, role, viewer, run, busy, notify, reload, openTodo } = useApp();
  const disciplines = dashboard!.disciplines;
  const [discipline, setDiscipline] = useState(initial?.discipline ?? disciplines[0]?.code ?? "");
  const [files, setFiles] = useState<{ models: FileRef[]; pdfs: FileRef[] }>({ models: [], pdfs: [] });
  const [filesError, setFilesError] = useState<string | null>(null);
  const [modelIds, setModelIds] = useState<string[]>([]);
  const [pdfIds, setPdfIds] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [fresh, setFresh] = useState<Finding[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(initial?.id ?? null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const base = `/ai-crosscheck/${encodeURIComponent(ctx.projectId)}`;

  useEffect(() => {
    let active = true;
    setFiles({ models: [], pdfs: [] });
    setFilesError(null);
    api<typeof files>(`${base}/files?discipline=${encodeURIComponent(discipline)}`)
      .then((found) => active && setFiles(found))
      .catch((err) => active && setFilesError(err.message));
    return () => { active = false; };
  }, [base, discipline]);

  const saved: Finding[] = dashboard!.checklist
    .filter((c) => c.sourceType === "IA_CRUCE" && c.discipline === discipline)
    .map((item) => ({ key: item.id, item, saved: true }));
  const findings = [...fresh, ...saved];
  const selected = findings.find((f) => f.key === selectedKey) ?? findings[0] ?? null;
  const item = selected?.item;
  // The plan the finding cites wins over the one chosen for the next analysis
  const cited = item?.evidencePdfName ? files.pdfs.find((f) => f.name === item.evidencePdfName) : undefined;
  const plan = cited ?? (pdfIds.length === 1 ? files.pdfs.find((f) => f.id === pdfIds[0]) : undefined) ?? null;
  const canEdit = role !== "LECTOR_GERENCIA";

  function changeDiscipline(code: string) {
    setDiscipline(code);
    setModelIds([]);
    setPdfIds([]);
    setFresh([]);
    setSelectedKey(null);
    setResult(null);
  }
  function chooseModel(ids: string[]) {
    setModelIds(ids);
    if (ids.length === 1) void viewer.apply(ids);
  }
  const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  const analyze = async () => {
    setRunning(true);
    await run(async () => {
      const res = await api<{ findings: ChecklistItem[]; analyzed: { models: FileRef[]; pdfs: FileRef[] }; warnings: string[] }>(
        base, "POST", { discipline, modelIds, pdfFileIds: pdfIds }
      );
      const stamp = Date.now();
      setFresh(res.findings.map((f, i) => ({ key: `nuevo-${stamp}-${i}`, item: f, saved: false })));
      setSelectedKey(res.findings.length ? `nuevo-${stamp}-0` : null);
      setPicking(false);
      setResult([
        `${plural(res.findings.length, "hallazgo", "hallazgos")} en ${plural(res.analyzed.models.length, "modelo", "modelos")} y ${plural(res.analyzed.pdfs.length, "plano", "planos")}.`,
        ...res.warnings,
      ].join(" "));
    });
    setRunning(false);
  };
  /** Pasa el hallazgo de la IA al checklist y devuelve el ítem guardado. */
  async function save(finding: Finding): Promise<ChecklistItem> {
    const { title, description, status, evidencePdfName, evidencePdfPage, linkedElementId } = finding.item;
    const res = await api<{ item: ChecklistItem }>(`${base}/findings`, "POST", {
      discipline, title, description, status: status === "CUMPLE" ? "CUMPLE" : "OBSERVACION", evidencePdfName, evidencePdfPage, linkedElementId,
    });
    setFresh((list) => list.filter((f) => f.key !== finding.key));
    setSelectedKey(res.item.id);
    await reload();
    return res.item;
  }
  const approve = async (finding: Finding) => {
    if (await run(async () => { await save(finding); })) notify("Hallazgo aprobado: ya está en la lista de verificación.");
  };
  const createTodo = (finding: Finding) => run(async () => {
    const target = finding.saved ? finding.item : await save(finding);
    openTodo(target, cited?.id);
  });
  const markDone = (finding: Finding) => run(async () => {
    await api(`/checklist/${finding.item.id}`, "PATCH", { status: "CUMPLE" });
    await reload();
  });

  return (
    <>
      <PageHeader title="Auditoría IA: Modelo 3D vs. Planos PDF" badge={<Badge tone="info">Motor: Gemini</Badge>}>
        <select aria-label="Disciplina" value={discipline} disabled={busy} onChange={(e) => changeDiscipline(e.target.value)}>
          {disciplines.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
        </select>
        <button className="btn" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>Seleccionar archivos</button>
        {canEdit && (
          <button className="btn btn-primary" disabled={busy} onClick={analyze}>
            {running ? "Analizando…" : findings.length ? "Re-ejecutar Cruce IA" : "Ejecutar Cruce IA"}
          </button>
        )}
      </PageHeader>

      {picking && (
        <Card title="Archivos para el próximo análisis" extra={<span className="muted">Sin marcar nada se usa la carpeta completa</span>}>
          <div className="grid-2">
            {([["Modelos 3D", files.models, modelIds, setModelIds, MAX_MODELS], ["Planos PDF", files.pdfs, pdfIds, setPdfIds, MAX_PDFS]] as const).map(
              ([label, list, ids, set, max]) => (
                <fieldset key={label}>
                  <legend>{label} ({ids.length} de máximo {max})</legend>
                  {list.length === 0 && <p className="muted">No hay archivos en la carpeta de la disciplina.</p>}
                  {list.map((f) => (
                    <Check key={f.id} label={f.name} checked={ids.includes(f.id)} disabled={!ids.includes(f.id) && ids.length >= max} onChange={() => set(toggle(ids, f.id))} />
                  ))}
                </fieldset>
              )
            )}
          </div>
        </Card>
      )}
      {filesError && <div className="info-banner">{filesError}</div>}
      {result && <div className="info-banner" role="status">{result}</div>}

      <Card>
        <div className="chips" role="group" aria-label="Hallazgos">
          {findings.length === 0 && <span className="muted">Esta disciplina no tiene hallazgos. Ejecuta el cruce para buscarlos.</span>}
          {findings.map((f, i) => (
            <button key={f.key} className="chip" aria-pressed={f === selected} onClick={() => setSelectedKey(f.key)}>
              Hallazgo {i + 1}: {f.item.title.replace(/^IA:\s*/, "")}{f.saved ? "" : " (por revisar)"}
            </button>
          ))}
        </div>
      </Card>

      <div className="grid-2">
        <Card title="Modelo 3D" extra={<FileSelect label="Modelo 3D" files={files.models} ids={modelIds} onChange={chooseModel} />}>
          <Viewer3D />
          <div className="row">
            <button className="btn btn-sm" disabled={!item?.linkedElementId} onClick={async () => notify((await zoomToElement(item!.linkedElementId!)).message)}>
              Zoom al elemento
            </button>
            <span className="muted">{item?.linkedElementId ? `Elemento ${item.linkedElementId}` : "Sin elemento vinculado"}</span>
          </div>
        </Card>
        <Card title="Plano PDF" extra={<FileSelect label="Plano PDF" files={files.pdfs} ids={pdfIds} onChange={setPdfIds} />}>
          <PdfPanel file={plan} page={cited ? item?.evidencePdfPage : undefined} />
        </Card>
      </div>

      {selected && item && (
        <Card title="Diagnóstico de la IA (Gemini)" extra={
          <Badge tone={item.status === "CUMPLE" ? "ok" : "warn"}>{!selected.saved ? "Por revisar" : item.status === "CUMPLE" ? "Cumple" : "Observación"}</Badge>
        }>
          <div className="row wrap">
            <div className="grow">
              <h3>{item.title}</h3>
              <p>{item.description}</p>
              {item.evidencePdfName && <p className="muted">Plano: {item.evidencePdfName}{item.evidencePdfPage ? ` (pág. ${item.evidencePdfPage})` : ""}</p>}
            </div>
            {canEdit && (
              <div className="row">
                <button className="btn" disabled={busy} title={selected.saved ? undefined : "También lo agrega a la lista de verificación"} onClick={() => createTodo(selected)}>
                  {selected.saved ? "+ Crear To-Do 3D" : "+ Aprobar y crear To-Do 3D"}
                </button>
                {!selected.saved && <>
                  <button className="btn" onClick={() => setFresh((list) => list.filter((f) => f !== selected))}>Descartar</button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => approve(selected)}>✓ Aprobar hallazgo</button>
                </>}
                {selected.saved && item.status !== "CUMPLE" && (
                  <button className="btn btn-primary" disabled={busy} onClick={() => markDone(selected)}>Marcar como Cumple</button>
                )}
              </div>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
