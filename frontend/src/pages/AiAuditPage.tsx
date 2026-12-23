import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { PdfPanel } from "../components/PdfPanel";
import { ProjectFilePicker } from "../components/ProjectFilePicker";
import { Badge, Card, PageHeader, Switch } from "../components/ui";
import { Viewer3D } from "../components/Viewer3D";
import { api } from "../services/apiClient";
import { ElementProperties, readSelectedProperties, TrimbleProjectFile, zoomToElement } from "../services/trimbleWorkspace";
import { inFolder, plural } from "../services/view";
import type { AdminData, AdminDiscipline, ChecklistItem, FileRef } from "../types";

const MAX_MODELS = 5;
const MAX_PDFS = 10;
type Finding = { key: string; item: ChecklistItem; saved: boolean };

/** Solo ofrece lo marcado en la lista de archivos: así no hay dos selecciones distintas. */
function MarkedSelect({ label, files, value, all, onChange }: {
  label: string; files: FileRef[]; value: string; all?: boolean; onChange: (id: string) => void;
}) {
  return (
    <select aria-label={label} value={value} disabled={files.length === 0} onChange={(e) => onChange(e.target.value)}>
      {files.length === 0 && <option value="">Ninguno marcado</option>}
      {all && files.length > 1 && <option value="">Todos los marcados ({files.length})</option>}
      {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
    </select>
  );
}

/** Archivos de ejemplo de todas las disciplinas. Solo se usa fuera de Trimble Connect. */
async function loadDemoFiles(base: string, disciplines: AdminDiscipline[]) {
  const lists = await Promise.all(disciplines.filter((d) => d.isActive).map(async (d) => {
    const found = await api<{ models: FileRef[]; pdfs: FileRef[] }>(`${base}/files?discipline=${encodeURIComponent(d.code)}`);
    const at = (files: FileRef[], path: string | null) => files.map((f) => ({ ...f, folderPath: path ?? "" }));
    return { models: at(found.models, d.modelFolderPath), pdfs: at(found.pdfs, d.docsFolderPath) };
  }));
  return { models: lists.flatMap((l) => l.models), pdfs: lists.flatMap((l) => l.pdfs) };
}

export function AiAuditPage({ initial }: { initial?: ChecklistItem }) {
  const { ctx, demo, dashboard, role, viewer, run, busy, notify, reload, openTodo } = useApp();
  const disciplines = dashboard!.disciplines;
  const [discipline, setDiscipline] = useState(initial?.discipline ?? disciplines[0]?.code ?? "");
  // Inside Trimble Connect the files always come from the open project, never from the examples
  const real = ctx.connectedToTrimble;
  const [demoFiles, setDemoFiles] = useState<{ models: TrimbleProjectFile[]; pdfs: TrimbleProjectFile[] }>({ models: [], pdfs: [] });
  const [demoModelIds, setDemoModelIds] = useState<string[]>([]);
  const [folders, setFolders] = useState<AdminDiscipline[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [pdfIds, setPdfIds] = useState<string[]>([]);
  const [shownPdfId, setShownPdfId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [picking, setPicking] = useState(!initial);
  const [properties, setProperties] = useState<ElementProperties | null>(null);
  const [fresh, setFresh] = useState<Finding[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(initial?.id ?? null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const base = `/ai-crosscheck/${encodeURIComponent(ctx.projectId)}`;

  useEffect(() => {
    let active = true;
    (async () => {
      const { disciplines: list } = await api<AdminData>(`/admin/${encodeURIComponent(ctx.projectId)}`);
      const examples = real ? null : await loadDemoFiles(base, list);
      if (!active) return;
      setFolders(list);
      if (examples) setDemoFiles(examples);
    })().catch((err) => {
      if (!active) return;
      setFolders([]);
      setFilesError(err.message);
    });
    return () => { active = false; };
  }, [base, real]);

  const { models, pdfs } = real ? viewer : demoFiles;
  const modelIds = real ? viewer.selectedIds : demoModelIds;
  const folder = folders?.find((d) => d.code === discipline);
  const loadingFiles = folders === null || (real && viewer.filesStatus === "loading" && models.length + pdfs.length === 0);
  // The demo server answers with invented findings: they must not point to real files or elements
  const example = demo && real;

  const saved: Finding[] = dashboard!.checklist
    .filter((c) => c.sourceType === "IA_CRUCE" && c.discipline === discipline)
    .map((item) => ({ key: item.id, item, saved: true }));
  const findings = [...fresh, ...saved];
  const selected = findings.find((f) => f.key === selectedKey) ?? findings[0] ?? null;
  const item = selected?.item;
  const sameName = example || !item?.evidencePdfName ? [] : pdfs.filter((f) => f.name === item.evidencePdfName);
  const cited = sameName.find((f) => pdfIds.includes(f.id))
    ?? sameName.find((f) => inFolder(f.folderPath, folder?.docsFolderPath ?? null)) ?? sameName[0];
  const markedPdfs = pdfs.filter((f) => pdfIds.includes(f.id));
  const planOptions = cited && !pdfIds.includes(cited.id) ? [cited, ...markedPdfs] : markedPdfs;
  const plan = planOptions.find((f) => f.id === shownPdfId) ?? cited ?? markedPdfs[0] ?? null;
  const markedModels = models.filter((f) => modelIds.includes(f.id));
  const shownModel = real
    ? (viewer.loadedIds.length === 1 && modelIds.includes(viewer.loadedIds[0]) ? viewer.loadedIds[0] : "")
    : "";
  const elementId = example ? undefined : item?.linkedElementId;
  const tooMany = modelIds.length > MAX_MODELS;
  const canEdit = role !== "LECTOR_GERENCIA";

  function markModels(ids: string[]) {
    if (!real) return setDemoModelIds(ids);
    viewer.select(ids);
    // The viewer never keeps showing a model that is no longer marked
    const kept = viewer.loadedIds.filter((id) => ids.includes(id));
    if (kept.length !== viewer.loadedIds.length) void viewer.load(kept);
    setProperties(null);
  }
  function markPdfs(ids: string[]) {
    const added = ids.find((id) => !pdfIds.includes(id));
    setPdfIds(ids);
    if (added) setShownPdfId(added);
  }
  function selectFinding(key: string | null) {
    setSelectedKey(key);
    setShownPdfId(null);
  }
  function changeDiscipline(code: string) {
    setDiscipline(code);
    markModels([]);
    setPdfIds([]);
    setFresh([]);
    selectFinding(null);
    setResult(null);
  }
  const showProperties = () => run(async () => {
    const found = await readSelectedProperties();
    setProperties(found);
    if (!found) notify("Selecciona primero un elemento en el visor 3D.");
  });

  const analyze = async () => {
    setRunning(true);
    await run(async () => {
      const res = await api<{ findings: ChecklistItem[]; analyzed: { models: FileRef[]; pdfs: FileRef[] }; warnings: string[] }>(
        base, "POST", { discipline, modelIds, pdfFileIds: pdfIds }
      );
      const stamp = Date.now();
      setFresh(res.findings.map((f, i) => ({ key: `nuevo-${stamp}-${i}`, item: f, saved: false })));
      selectFinding(res.findings.length ? `nuevo-${stamp}-0` : null);
      setPicking(false);
      setResult(example ? "Simulación: estos hallazgos son de ejemplo. La IA no leyó tus archivos porque el servidor está en modo demostración." : [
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
        <button className="btn" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
          {modelIds.length + pdfIds.length ? `Archivos (${modelIds.length + pdfIds.length})` : "Seleccionar archivos"}
        </button>
        {canEdit && (
          <button className="btn btn-primary" disabled={busy || tooMany} onClick={analyze}>
            {running ? "Analizando…" : findings.length ? "Re-ejecutar Cruce IA" : "Ejecutar Cruce IA"}
          </button>
        )}
      </PageHeader>

      {example && <div className="info-banner">Modo demostración: los modelos y planos son los de tu proyecto, pero los hallazgos son de ejemplo.</div>}
      {picking && (
        <Card
          title={`Archivos para el próximo análisis · ${real ? "Trimble Connect" : "Ejemplo"} (${plural(models.length, "modelo", "modelos")} · ${pdfs.length} PDF)`}
          extra={<div className="row"><Switch checked={showAll} label="Mostrar todo el proyecto" onChange={setShowAll} /><span>Mostrar todo el proyecto</span></div>}
        >
          <div className="grid-2">
            <ProjectFilePicker title="Modelos 3D" noun="modelos 3D" files={models} ids={modelIds} max={MAX_MODELS}
              folder={folder?.modelFolderPath ?? null} showAll={showAll} loading={loadingFiles} onChange={markModels} />
            <ProjectFilePicker title="Planos PDF" noun="planos PDF" files={pdfs} ids={pdfIds} max={MAX_PDFS}
              folder={folder?.docsFolderPath ?? null} showAll={showAll} loading={loadingFiles} onChange={markPdfs} />
          </div>
          <p className="muted">Si no marcas modelos o planos, el cruce usa los de la carpeta de la disciplina.</p>
          {real && (viewer.filesStatus === "error" || !viewer.filesComplete) && (
            <div className="row muted">No se pudieron leer todas las carpetas del proyecto. <button className="link" onClick={viewer.reloadFiles}>Reintentar</button></div>
          )}
        </Card>
      )}
      {tooMany && <div className="info-banner">Hay {modelIds.length} modelos marcados y el cruce admite {MAX_MODELS}. Desmarca algunos para ejecutarlo.</div>}
      {filesError && <div className="info-banner">{filesError}</div>}
      {result && <div className="info-banner" role="status">{result}</div>}

      <Card>
        <div className="chips" role="group" aria-label="Hallazgos">
          {findings.length === 0 && <span className="muted">Esta disciplina no tiene hallazgos. Ejecuta el cruce para buscarlos.</span>}
          {findings.map((f, i) => (
            <button key={f.key} className="chip" aria-pressed={f === selected} onClick={() => selectFinding(f.key)}>
              Hallazgo {i + 1}: {f.item.title.replace(/^IA:\s*/, "")}{f.saved ? "" : " (por revisar)"}
            </button>
          ))}
        </div>
      </Card>

      <div className="grid-2">
        <Card title="Modelo 3D" extra={
          <MarkedSelect label="Modelo 3D" files={markedModels} value={markedModels.length === 1 ? markedModels[0].id : shownModel} all
            onChange={(id) => real && viewer.load(id ? [id] : undefined)} />
        }>
          <Viewer3D marked={modelIds.length}>
            <button className="btn btn-sm push" disabled={!elementId || (real && viewer.loadedIds.length === 0)}
              title={elementId ? `Elemento ${elementId}` : "El hallazgo no tiene un elemento vinculado"}
              onClick={async () => notify((await zoomToElement(elementId!)).message)}>
              Zoom al elemento
            </button>
            <button className="btn btn-sm" disabled={viewer.loadedIds.length === 0} title="Del elemento seleccionado en el visor" onClick={showProperties}>Propiedades</button>
          </Viewer3D>
          {properties && (
            <div className="panel">
              <div className="row"><h3>{properties.name}</h3><button className="link push" onClick={() => setProperties(null)}>Cerrar</button></div>
              <div className="table-wrap scroll"><table><tbody>
                {properties.rows.map((r, i) => <tr key={i}><td className="muted">{r.group}</td><td>{r.name}</td><td>{r.value}</td></tr>)}
                {properties.rows.length === 0 && <tr><td className="muted">Este elemento no tiene propiedades.</td></tr>}
              </tbody></table></div>
            </div>
          )}
        </Card>
        <Card title="Plano PDF" extra={<MarkedSelect label="Plano PDF" files={planOptions} value={plan?.id ?? ""} onChange={setShownPdfId} />}>
          <PdfPanel file={plan} page={plan && plan === cited ? item?.evidencePdfPage : undefined} />
        </Card>
      </div>

      {selected && item && (
        <Card title="Diagnóstico de la IA (Gemini)" extra={
          <div className="row">{example && <Badge tone="info">Ejemplo</Badge>}<Badge tone={item.status === "CUMPLE" ? "ok" : "warn"}>{!selected.saved ? "Por revisar" : item.status === "CUMPLE" ? "Cumple" : "Observación"}</Badge></div>
        }>
          <div className="row wrap">
            <div className="grow">
              <h3>{item.title}</h3>
              <p>{item.description}</p>
              {item.evidencePdfName && !example && <p className="muted">Plano: {item.evidencePdfName}{item.evidencePdfPage ? ` (pág. ${item.evidencePdfPage})` : ""}</p>}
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
