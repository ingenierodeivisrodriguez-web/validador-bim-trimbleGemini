import { useEffect, useRef, useState } from "react";
import {
  connectToTrimbleWorkspace,
  fetchProjectModelsFromTrimble,
  focusElementIn3DViewer,
  hideViewerChromeAndConnect,
  onAccessTokenReceived,
  toggleProjectModelsInViewer,
  TrimbleContextInfo,
  TrimbleModelItem,
} from "./services/trimbleWorkspace";

type UserRole =
  | "COORDINADOR_BIM"
  | "DISENADOR_ARQ"
  | "DISENADOR_EST"
  | "DISENADOR_MEP"
  | "LECTOR_GERENCIA";

type ActiveScreen = "dashboard" | "compare" | "ai-audit" | "admin" | "report";

interface AlertPill {
  id: string;
  severity: "warning" | "danger" | "success" | "info";
  text: string;
  actionLabel?: string;
  targetType?: "CHECKLIST" | "PDF" | "TIMELINE" | "COMPARE";
  targetId?: string;
}

interface ChecklistItem {
  id: string;
  discipline: string;
  title: string;
  description: string;
  sourceType: "MANUAL" | "IA_CRUCE" | "CLASH";
  status: "CUMPLE" | "OBSERVACION" | "PENDIENTE";
  evidencePdfName?: string;
  evidencePdfPage?: number;
  linkedElementId?: string;
}

interface MilestoneItem {
  id: string;
  name: string;
  status: "COMPLETADO" | "EN_CURSO" | "PENDIENTE";
  gateMinPercent: number;
  dueDate: string;
  isGateLocked: boolean;
  lockReason?: string;
}

interface ModelChangeItem {
  id: string;
  elementId: string;
  elementName: string;
  category: string;
  changeType: "AGREGADO" | "MODIFICADO" | "PARAMETRO" | "ELIMINADO";
  detailSummary: string;
  previousValue?: string;
  newValue?: string;
  revalidated: boolean;
}

interface DashboardData {
  projectId: string;
  projectName: string;
  modelName: string;
  userEmail: string;
  role: UserRole;
  globalPercent: number;
  disciplineProgress: Record<string, number>;
  alerts: AlertPill[];
  checklist: ChecklistItem[];
  milestones: MilestoneItem[];
  changesSummary: {
    fromVersion: string;
    toVersion: string;
    totalChanges: number;
    pendingRevalidation: number;
  };
}

interface AdminData {
  masterAccountStatus: string;
  roles: Array<{ id: string; user_email: string; role_code: UserRole; is_active: boolean }>;
  folderRules: Array<{
    id: string;
    discipline: string;
    model_folder_path: string;
    docs_folder_path: string;
    ai_enabled: boolean;
  }>;
}

const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE ||
  "http://localhost:4000/api";

export default function App() {
  const [ctx, setCtx] = useState<TrimbleContextInfo | null>(null);
  const [role, setRole] = useState<UserRole>("COORDINADOR_BIM");
  const [screen, setScreen] = useState<ActiveScreen>("dashboard");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [changes, setChanges] = useState<ModelChangeItem[]>([]);
  const [changeFilter, setChangeFilter] = useState<string>("TODOS");
  const [selectedChange, setSelectedChange] = useState<ModelChangeItem | null>(null);
  const [selectedAuditItem, setSelectedAuditItem] = useState<ChecklistItem | null>(null);
  const [adminData, setAdminData] = useState<AdminData | null>(null);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserRole, setNewUserRole] = useState<UserRole>("DISENADOR_EST");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const viewerIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [trimbleToken, setTrimbleToken] = useState<string | null>(null);
  const [projectModels, setProjectModels] = useState<TrimbleModelItem[]>([]);
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>([]);
  const [appliedModelIds, setAppliedModelIds] = useState<string[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);

  async function loadDashboard(projectId: string, userEmail: string, activeRole: UserRole) {
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/dashboard/${projectId}`, {
        headers: { "x-user-email": userEmail, "x-user-role": activeRole },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Error HTTP ${res.status}`);
      setDashboard(json);
    } catch (err) {
      setErrorMsg(
        `No se pudo conectar con el servidor API (${API_BASE}): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  async function openCompareMode() {
    if (!ctx) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/compare-versions/${ctx.projectId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al cargar cambios");
      setChanges(json.changes);
      setSelectedChange(json.changes[0] || null);
      setScreen("compare");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function openAdminScreen() {
    if (!ctx) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/admin/${ctx.projectId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error cargando configuración");
      setAdminData(json);
      setScreen("admin");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  function openAiAudit(item: ChecklistItem) {
    setSelectedAuditItem(item);
    setScreen("ai-audit");
  }

  async function handleSelectChange(change: ModelChangeItem) {
    setSelectedChange(change);
    const result = await focusElementIn3DViewer(change.elementId);
    setActionNotice(result.message);
  }

  async function handleRevalidateChange(changeId: string) {
    if (!ctx) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/compare-versions/${changeId}/revalidate`, {
        method: "PATCH",
        headers: { "x-user-role": role, "x-user-email": ctx.userEmail },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No autorizado");
      setChanges((prev) => prev.map((c) => (c.id === changeId ? { ...c, revalidated: true } : c)));
      setActionNotice("Cambio marcado como revalidado.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggleChecklist(item: ChecklistItem, forcedStatus?: ChecklistItem["status"]) {
    if (!ctx) return;
    setErrorMsg(null);
    const nextStatus = forcedStatus || (item.status === "CUMPLE" ? "OBSERVACION" : "CUMPLE");
    try {
      const res = await fetch(`${API_BASE}/checklist/${item.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": role,
          "x-user-email": ctx.userEmail,
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No autorizado");
      await loadDashboard(ctx.projectId, ctx.userEmail, role);
      if (selectedAuditItem?.id === item.id) {
        setSelectedAuditItem({ ...item, status: nextStatus });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRunAiCheck() {
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/ai-crosscheck`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ discipline: "ESTRUCTURA" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error en cruce IA");
      setActionNotice(
        `Cruce IA ejecutado: ${json.findings.length} hallazgo(s) verificados contra carpeta PDF.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleAssignRole() {
    if (!ctx || !newUserEmail.trim()) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/admin/${ctx.projectId}/roles`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": role,
          "x-user-email": ctx.userEmail,
        },
        body: JSON.stringify({ user_email: newUserEmail.trim(), role_code: newUserRole }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No autorizado");
      setNewUserEmail("");
      await openAdminScreen();
      setActionNotice("Rol asignado correctamente.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    onAccessTokenReceived((token) => setTrimbleToken(token));
    connectToTrimbleWorkspace().then((info) => {
      setCtx(info);
      if (info.accessToken) setTrimbleToken(info.accessToken);
      loadDashboard(info.projectId, info.userEmail, role);
    });
  }, []);

  useEffect(() => {
    if (trimbleToken && ctx?.projectId) {
      fetchProjectModelsFromTrimble(ctx.projectId, trimbleToken, ctx.projectLocation)
        .then((models) => setProjectModels(models))
        .catch((err) =>
          setErrorMsg(`No se pudieron listar los modelos: ${err instanceof Error ? err.message : String(err)}`)
        );
    }
  }, [trimbleToken, ctx?.projectId, ctx?.projectLocation]);

  async function handleViewerIframeLoad() {
    if (!viewerIframeRef.current || !ctx?.connectedToTrimble || !ctx?.projectId) return;
    try {
      await hideViewerChromeAndConnect(
        viewerIframeRef.current,
        ctx.projectId,
        trimbleToken,
        selectedModelIds
      );
    } catch (err) {
      setErrorMsg(
        `Error conectando Minivisor 3D: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  function handleToggleModel(modelId: string) {
    const isSelected = selectedModelIds.includes(modelId);
    setSelectedModelIds(
      isSelected
        ? selectedModelIds.filter((id) => id !== modelId)
        : [...selectedModelIds, modelId]
    );
  }

  async function handleApplyModels() {
    setErrorMsg(null);
    setAppliedModelIds([...selectedModelIds]);
    setModelPickerOpen(false);
    if (viewerIframeRef.current && ctx?.projectId) {
      try {
        await hideViewerChromeAndConnect(
          viewerIframeRef.current,
          ctx.projectId,
          trimbleToken,
          selectedModelIds
        );
      } catch (err) {
        setErrorMsg(
          `Error cargando modelos en el visor: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  useEffect(() => {
    if (ctx) loadDashboard(ctx.projectId, ctx.userEmail, role);
  }, [role]);

  const filteredChanges = changes.filter((c) => {
    if (changeFilter === "TODOS") return true;
    if (changeFilter === "MODIFICADOS") return c.changeType === "MODIFICADO" || c.changeType === "PARAMETRO";
    return c.changeType === changeFilter;
  });

  return (
    <div className="app-shell">
      <header className="header-bar">
        <div className="header-title-group">
          <h1>
            {screen === "compare" && "Validador BIM - Comparación de Versiones: Rev. 04 vs Rev. 03"}
            {screen === "ai-audit" && "Validador BIM - Auditoría IA: Modelo 3D vs. Plano PDF"}
            {screen === "admin" && "Validador BIM - Configuración y Permisos"}
            {screen === "report" && "Vista Previa: Reporte Ejecutivo de Diseño BIM"}
            {screen === "dashboard" && "Validador BIM - Control de Diseño"}
          </h1>
          <span className="role-badge">Rol: {role}</span>
          <select
            className="btn btn-sm"
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            title="Simulador de rol de cuenta técnica maestra"
          >
            <option value="COORDINADOR_BIM">COORDINADOR_BIM</option>
            <option value="DISENADOR_EST">DISENADOR_EST</option>
            <option value="DISENADOR_MEP">DISENADOR_MEP</option>
            <option value="LECTOR_GERENCIA">LECTOR_GERENCIA</option>
          </select>
        </div>

        <div className="header-actions">
          {screen !== "dashboard" ? (
            <button className="btn" onClick={() => setScreen("dashboard")}>
              ← Volver al Tablero
            </button>
          ) : (
            <>
              <button className="btn" onClick={openAdminScreen}>
                ⚙ Configuración y Roles
              </button>
              <button className="btn" onClick={() => setScreen("report")}>
                Exportar Reporte PDF/Excel
              </button>
              <button className="btn btn-primary" onClick={handleRunAiCheck}>
                Ejecutar Validación IA
              </button>
            </>
          )}
        </div>
      </header>

      {ctx?.warningMessage && <div className="info-banner">{ctx.warningMessage}</div>}
      {actionNotice && <div className="info-banner">{actionNotice}</div>}
      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      {/* PANTALLA 1: TABLERO PRINCIPAL */}
      {dashboard && screen === "dashboard" && (
        <>
          <div className="alert-pills-row">
            {dashboard.alerts.map((al) => (
              <div key={al.id} className={`pill pill-${al.severity}`}>
                <span>{al.text}</span>
                {al.actionLabel && (
                  <button
                    className="pill-link"
                    onClick={() => {
                      const match = dashboard.checklist.find((c) => c.id === al.targetId);
                      if (match) openAiAudit(match);
                      else setActionNotice(`Revisando: ${al.text}`);
                    }}
                  >
                    {al.actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="main-grid">
            <section className="card">
              <div className="card-title">
                <span>Minivisor 3D - {dashboard.projectName}</span>
                <span style={{ fontSize: 12, color: "#64748b" }}>{dashboard.modelName}</span>
              </div>
              <div className="viewer-box" style={{ padding: 0, overflow: "hidden" }}>
                <div style={{ padding: "8px 12px", background: "#fff", borderBottom: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <button className="viewer-badge-btn" onClick={openCompareMode}>
                    🔄 {dashboard.changesSummary.toVersion} vs {dashboard.changesSummary.fromVersion}:{" "}
                    {dashboard.changesSummary.pendingRevalidation} cambios por revalidar (Abrir Comparador)
                  </button>
                  <span style={{ fontSize: 11, color: "#64748b" }}>Proyecto: {ctx?.projectId}</span>
                </div>
                <iframe
                  ref={viewerIframeRef}
                  onLoad={handleViewerIframeLoad}
                  title="Minivisor 3D Trimble Connect"
                  src={
                    ctx?.connectedToTrimble && ctx?.projectId
                      ? `https://web.connect.trimble.com/?isEmbedded=true&projectId=${encodeURIComponent(
                          ctx.projectId
                        )}`
                      : "about:blank"
                  }
                  style={{ width: "100%", height: "100%", border: "none", flex: 1 }}
                  allow="fullscreen"
                />
              </div>
              <div style={{ position: "relative", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button className="btn btn-sm" onClick={() => setModelPickerOpen((o) => !o)}>
                    📦 Seleccionar Modelos ({selectedModelIds.length}/{projectModels.length}) ▾
                  </button>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={handleApplyModels}
                    disabled={selectedModelIds.length === 0}
                  >
                    Cargar en Visor ({selectedModelIds.length})
                  </button>
                </div>
                <span style={{ fontSize: 11, color: "#64748b" }}>
                  Marca varios modelos y pulsa Cargar en Visor
                </span>
              </div>
              {modelPickerOpen && (
                <div style={{ border: "1px solid #cbd5e1", borderRadius: 8, padding: 10, background: "#f8fafc", maxHeight: 170, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
                  {projectModels.length === 0 ? (
                    <span style={{ fontSize: 12, color: "#64748b" }}>
  {trimbleToken
    ? "No se encontraron archivos 3D (.ifc, .trb, .rvt, .skp) en este proyecto."
    : "Acepta el permiso de acceso de Validador BIM en Trimble Connect para listar tus modelos."}
</span>
                  ) : (
                    projectModels.map((m) => (
                      <label key={m.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={selectedModelIds.includes(m.id)}
                          onChange={() => handleToggleModel(m.id)}
                        />
                        <span>{m.name}</span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </section>

            <div className="right-column">
              <section className="card">
                <div className="card-title">Avance Total: {dashboard.globalPercent}%</div>
                <div className="progress-row">
                  <div
                    className="progress-ring"
                    style={{
                      background: `conic-gradient(#0063a3 ${dashboard.globalPercent * 3.6}deg, #e2e8f0 0deg)`,
                    }}
                  >
                    <span
                      style={{
                        background: "#fff",
                        width: 72,
                        height: 72,
                        borderRadius: "50%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {dashboard.globalPercent}%
                    </span>
                  </div>
                  <div className="discipline-bars">
                    {(["ARQUITECTURA", "ESTRUCTURA", "MEP"] as const).map((disc) => {
                      const val = dashboard.disciplineProgress[disc] ?? 0;
                      const color = val >= 80 ? "#16a34a" : val >= 60 ? "#0063a3" : "#d97706";
                      return (
                        <div key={disc}>
                          <div className="bar-item-label">
                            <span>{disc}</span>
                            <span>{val}%</span>
                          </div>
                          <div className="bar-track">
                            <div className="bar-fill" style={{ width: `${val}%`, background: color }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>

              <section className="card">
                <div className="card-title">Lista de Verificación de Calidad & IA (Modelo vs. PDF)</div>
                <div className="checklist-list">
                  {dashboard.checklist.map((item) => (
                    <div key={item.id} className="checklist-row">
                      <div className="checklist-meta">
                        <h4>
                          {item.status === "CUMPLE" ? "✅" : "⚠️"} {item.title}
                        </h4>
                        <p>
                          {item.description}
                          {item.evidencePdfName ? ` · 📄 ${item.evidencePdfName} (pág. ${item.evidencePdfPage})` : ""}
                        </p>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        {item.sourceType === "IA_CRUCE" && (
                          <button className="btn btn-sm" onClick={() => openAiAudit(item)}>
                            Ver Cruce IA
                          </button>
                        )}
                        {item.linkedElementId && (
                          <button
                            className="btn btn-sm"
                            onClick={() => focusElementIn3DViewer(item.linkedElementId!)}
                          >
                            + To-Do 3D
                          </button>
                        )}
                        <button className="btn btn-sm" onClick={() => handleToggleChecklist(item)}>
                          {item.status === "CUMPLE" ? "Cumple" : "Aprobar"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>

          <section className="card">
            <div className="card-title">Línea de Tiempo de Hitos</div>
            <div className="timeline-track">
              {dashboard.milestones.map((ms) => (
                <div
                  key={ms.id}
                  className={`milestone-node ${
                    ms.status === "COMPLETADO" ? "done" : ms.status === "EN_CURSO" ? "active" : ""
                  }`}
                >
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{ms.name}</div>
                  <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                    {ms.status} · Meta {ms.gateMinPercent}%
                  </div>
                  {ms.isGateLocked && (
                    <div style={{ fontSize: 11, color: "#b45309", marginTop: 4 }}>
                      🔒 {ms.lockReason}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* PANTALLA 2: MODO COMPARACIÓN DE VERSIONES */}
      {screen === "compare" && (
        <>
          <div className="alert-pills-row">
            <button className="pill pill-info" onClick={() => setChangeFilter("TODOS")}>
              Todos ({changes.length})
            </button>
            <button className="pill pill-success" onClick={() => setChangeFilter("AGREGADO")}>
              🟢 Agregados ({changes.filter((c) => c.changeType === "AGREGADO").length})
            </button>
            <button className="pill pill-warning" onClick={() => setChangeFilter("MODIFICADOS")}>
              🟠 Modificados / Parámetros (
              {changes.filter((c) => c.changeType === "MODIFICADO" || c.changeType === "PARAMETRO").length})
            </button>
            <button className="pill pill-danger" onClick={() => setChangeFilter("ELIMINADO")}>
              🔴 Eliminados ({changes.filter((c) => c.changeType === "ELIMINADO").length})
            </button>
          </div>

          <div className="main-grid">
            <section className="card">
              <div className="card-title">Visualizador 3D - Comparación</div>
              <div className="viewer-box">
                <div style={{ fontSize: 12, fontWeight: 600 }}>
                  {selectedChange
                    ? `Elemento enfocado: ${selectedChange.elementName} (${selectedChange.elementId})`
                    : "Selecciona un cambio de la derecha para acercar la cámara"}
                </div>
                {selectedChange && (
                  <div
                    style={{
                      background: "#fff",
                      border: "1px solid #cbd5e1",
                      borderRadius: 8,
                      padding: 12,
                      maxWidth: 380,
                      margin: "0 auto",
                    }}
                  >
                    <strong>{selectedChange.elementName}</strong> · {selectedChange.changeType}
                    <div style={{ fontSize: 12, marginTop: 4 }}>{selectedChange.detailSummary}</div>
                    {selectedChange.previousValue && (
                      <div style={{ fontSize: 12, color: "#0063a3", marginTop: 4 }}>
                        {selectedChange.previousValue} → {selectedChange.newValue}
                      </div>
                    )}
                  </div>
                )}
                <div style={{ fontSize: 11, color: "#64748b" }}>
                  Verde: Agregado · Naranja: Modificado/Parámetro · Rojo punteado: Eliminado
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-title">Cambios Detectados ({filteredChanges.length})</div>
              <div className="checklist-list">
                {filteredChanges.map((chg) => (
                  <div
                    key={chg.id}
                    className={`change-row ${selectedChange?.id === chg.id ? "selected" : ""}`}
                    onClick={() => handleSelectChange(chg)}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {chg.changeType === "ELIMINADO"
                          ? "🔴"
                          : chg.changeType === "AGREGADO"
                          ? "🟢"
                          : "🟠"}{" "}
                        {chg.elementName}
                      </div>
                      <div style={{ fontSize: 12, color: "#64748b" }}>{chg.detailSummary}</div>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      {!chg.revalidated ? (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRevalidateChange(chg.id);
                          }}
                        >
                          Revalidar
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, fontWeight: 600, color: "#16a34a" }}>✅ Revalidado</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      {/* PANTALLA 3: AUDITORÍA IA (MODELO 3D VS PLANO PDF) */}
      {screen === "ai-audit" && selectedAuditItem && (
        <>
          <div className="alert-pills-row">
            <div className="pill pill-warning">⚠ Hallazgo IA: {selectedAuditItem.title}</div>
            <div className="pill pill-info">
              📄 Archivo: {selectedAuditItem.evidencePdfName || "Carpeta PDF del diseñador"}{" "}
              {selectedAuditItem.evidencePdfPage ? `(Pág. ${selectedAuditItem.evidencePdfPage})` : ""}
            </div>
          </div>

          <div className="main-grid">
            <section className="card">
              <div className="card-title">Elemento en Modelo 3D</div>
              <div className="viewer-box">
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  Elemento vinculado: {selectedAuditItem.linkedElementId || "N/A"}
                </div>
                <div className="viewer-center-hint">
                  Enfoque automático en Trimble Connect 3D sobre los elementos detectados por la IA.
                </div>
                <div style={{ background: "#fff", padding: 10, borderRadius: 6, fontSize: 12 }}>
                  <strong>Detectado en 3D:</strong> {selectedAuditItem.description}
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-title">
                Plano del Diseñador: {selectedAuditItem.evidencePdfName || "Sin PDF asignado"}
              </div>
              <div className="viewer-box" style={{ background: "#fff" }}>
                <div className="pill pill-warning" style={{ alignSelf: "flex-start" }}>
                  🤖 IA: {selectedAuditItem.description}
                </div>
                <div className="viewer-center-hint">
                  Aquí se renderiza la página {selectedAuditItem.evidencePdfPage || 1} del plano PDF
                  obtenido desde la Cuenta Técnica Maestra.
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button className="btn btn-sm" onClick={handleRunAiCheck}>
                    Re-analizar con IA
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => handleToggleChecklist(selectedAuditItem, "CUMPLE")}
                  >
                    Marcar como Cumple
                  </button>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      setActionNotice(
                        `To-Do 3D creado para ${selectedAuditItem.title} con referencia al elemento ${selectedAuditItem.linkedElementId}.`
                      )
                    }
                  >
                    + Crear To-Do 3D al Diseñador
                  </button>
                </div>
              </div>
            </section>
          </div>
        </>
      )}

      {/* PANTALLA 4: CONFIGURACIÓN Y PERMISOS */}
      {screen === "admin" && adminData && (
        <>
          <div className="pill pill-success" style={{ justifyContent: "space-between", padding: "10px 14px" }}>
            <span>● Cuenta Técnica Maestra: {adminData.masterAccountStatus}</span>
            <button
              className="btn btn-sm"
              onClick={async () => {
                const res = await fetch(`${API_BASE}/admin/${ctx?.projectId}/test-master-connection`);
                const json = await res.json();
                setActionNotice(json.ok ? json.message : json.error);
              }}
            >
              Probar Conexión
            </button>
          </div>

          <div className="main-grid">
            <section className="card">
              <div className="card-title">Permisos por Rol en el Proyecto</div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="btn"
                  style={{ flex: 1, textAlign: "left" }}
                  placeholder="correo@empresa.com"
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                />
                <select
                  className="btn"
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                >
                  <option value="COORDINADOR_BIM">COORDINADOR_BIM</option>
                  <option value="DISENADOR_EST">DISENADOR_EST</option>
                  <option value="DISENADOR_ARQ">DISENADOR_ARQ</option>
                  <option value="DISENADOR_MEP">DISENADOR_MEP</option>
                  <option value="LECTOR_GERENCIA">LECTOR_GERENCIA</option>
                </select>
                <button className="btn btn-primary" onClick={handleAssignRole}>
                  + Asignar
                </button>
              </div>
              <div className="checklist-list">
                {adminData.roles.map((r) => (
                  <div key={r.id} className="checklist-row">
                    <div>
                      <strong>{r.user_email}</strong>
                      <p style={{ fontSize: 12, color: "#64748b" }}>{r.role_code}</p>
                    </div>
                    <span className="pill pill-success">Activo</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="card">
              <div className="card-title">Carpetas Vigiladas por IA (M3D vs. PDF)</div>
              <div className="checklist-list">
                {adminData.folderRules.map((fr) => (
                  <div key={fr.id} className="checklist-row">
                    <div>
                      <strong>{fr.discipline}</strong>
                      <p style={{ fontSize: 12, color: "#64748b" }}>
                        {fr.model_folder_path} vs {fr.docs_folder_path}
                      </p>
                    </div>
                    <span className="pill pill-success">{fr.ai_enabled ? "IA Activa" : "Inactiva"}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      {/* PANTALLA 5: VISTA PREVIA DE REPORTE EJECUTIVO */}
      {screen === "report" && dashboard && (
        <section className="card" style={{ maxWidth: 820, margin: "0 auto", width: "100%" }}>
          <div className="card-title">
            <span>INFORME EJECUTIVO DE VALIDACIÓN BIM - {dashboard.projectName}</span>
            <div style={{ display: "flex", gap: 8 }}>
              <a
                className="btn btn-sm"
                href={`${API_BASE}/reports/${dashboard.projectId}/excel`}
                target="_blank"
                rel="noreferrer"
              >
                Descargar Excel (.xlsx)
              </a>
              <a
                className="btn btn-sm btn-primary"
                href={`${API_BASE}/reports/${dashboard.projectId}/pdf`}
                target="_blank"
                rel="noreferrer"
              >
                Descargar PDF
              </a>
            </div>
          </div>
          <p style={{ fontSize: 12, color: "#64748b" }}>
            Modelo: {dashboard.modelName} · Emitido por: {dashboard.userEmail} ({dashboard.role})
          </p>
          <div className="alert-pills-row">
            <span className="pill pill-info">Avance Global: {dashboard.globalPercent}%</span>
            <span className="pill pill-success">
              Arquitectura: {dashboard.disciplineProgress.ARQUITECTURA}%
            </span>
            <span className="pill pill-info">
              Estructura: {dashboard.disciplineProgress.ESTRUCTURA}%
            </span>
            <span className="pill pill-warning">MEP: {dashboard.disciplineProgress.MEP}%</span>
          </div>
          <div className="checklist-list">
            {dashboard.checklist.map((c) => (
              <div key={c.id} className="checklist-row">
                <div>
                  <strong>{c.title}</strong>
                  <p style={{ fontSize: 12, color: "#64748b" }}>{c.description}</p>
                </div>
                <span className={`pill ${c.status === "CUMPLE" ? "pill-success" : "pill-warning"}`}>
                  {c.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
