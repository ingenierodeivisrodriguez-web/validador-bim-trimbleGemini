import { useEffect, useRef, useState } from "react";
import { AppContext, AppState, Screen } from "./appContext";
import { ContactLicenseModal } from "./components/ContactLicenseModal";
import { CreateTodoModal } from "./components/CreateTodoModal";
import { Badge, Card } from "./components/ui";
import { useViewer } from "./components/useViewer";
import { AdminRolesPage } from "./pages/AdminRolesPage";
import { AiAuditPage } from "./pages/AiAuditPage";
import { CompareVersionsPage } from "./pages/CompareVersionsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { ReportComparePage } from "./pages/ReportComparePage";
import { ReportHistoryPage } from "./pages/ReportHistoryPage";
import { ReportPreviewPage } from "./pages/ReportPreviewPage";
import { SuperAdminPage } from "./pages/SuperAdminPage";
import { api, ApiError, isDemoServer, setApiToken, setDemoIdentity } from "./services/apiClient";
import { connectToTrimbleWorkspace, onAccessTokenReceived, TrimbleContextInfo } from "./services/trimbleWorkspace";
import { ROLE_NAMES } from "./services/view";
import type { ChecklistItem, DashboardData, UserRole } from "./types";

export default function App() {
  const [ctx, setCtx] = useState<TrimbleContextInfo | null>(null);
  const [demo, setDemo] = useState<boolean | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [demoRole, setDemoRole] = useState<UserRole>("COORDINADOR_BIM");
  const [screen, setScreen] = useState<Screen>({ name: "dashboard" });
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [licenseMessage, setLicenseMessage] = useState<string | null>(null);
  const [superAdmin, setSuperAdmin] = useState(false);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [todo, setTodo] = useState<{ item: ChecklistItem; pdfFileId?: string } | null>(null);
  const [licensesOpen, setLicensesOpen] = useState(false);
  const loadId = useRef(0);
  const viewer = useViewer(ctx, token, setError);

  useEffect(() => {
    const accept = (value: string) => {
      setApiToken(value);
      setToken(value);
    };
    onAccessTokenReceived(accept);
    void isDemoServer().then(setDemo);
    void connectToTrimbleWorkspace().then((info) => {
      setCtx(info);
      if (info.accessToken) accept(info.accessToken);
    });
  }, []);

  async function run(action: () => Promise<void>): Promise<boolean> {
    setPending((n) => n + 1);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setPending((n) => n - 1);
    }
  }

  async function loadDashboard() {
    if (!ctx) return;
    const id = ++loadId.current; // Only the latest answer counts if the role changes midway
    try {
      const data = await api<DashboardData>(`/dashboard/${encodeURIComponent(ctx.projectId)}`);
      if (id !== loadId.current) return;
      setDashboard(data);
      setLicenseMessage(null);
    } catch (err) {
      if (id !== loadId.current) return;
      if (!(err instanceof ApiError) || err.code !== "LICENSE_INACTIVE") throw err;
      setDashboard(null);
      setLicenseMessage(err.message);
    }
  }

  // With real data the server needs the token, which arrives once the user grants permission
  const ready = ctx !== null && demo !== null && (demo || token !== null);
  useEffect(() => {
    if (!ready || !ctx) return;
    if (demo) setDemoIdentity(ctx.userEmail, demoRole);
    void run(loadDashboard);
    api<{ isSuperAdmin: boolean }>(`/licenses/status/${encodeURIComponent(ctx.projectId)}`)
      .then((s) => setSuperAdmin(s.isSuperAdmin))
      .catch(() => setSuperAdmin(false));
  }, [ready, ctx, demoRole, token]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!ctx || demo === null) return <div className="app-shell"><p className="muted" role="status">Conectando con Trimble Connect…</p></div>;

  const role = dashboard?.role ?? (demo ? demoRole : "LECTOR_GERENCIA");
  const go = (next: Screen) => {
    setError(null);
    setScreen(next);
    window.scrollTo(0, 0);
  };
  const app: AppState = {
    ctx, demo, dashboard, role, viewer, busy: pending > 0, error, go, notify: setNotice, setError, reload: loadDashboard, run,
    openTodo: (item, pdfFileId) => { setError(null); setTodo({ item, pdfFileId }); },
    openLicenses: () => setLicensesOpen(true),
  };
  const coordinator = role === "COORDINADOR_BIM";
  const onSuperAdmin = screen.name === "super-admin" && superAdmin;

  return (
    <AppContext.Provider value={app}>
      <div className="app-shell">
        {screen.name === "dashboard" && (
          <header className="page-header">
            <span className="logo" aria-hidden>VB</span>
            <h1>Validador BIM - Control de Diseño</h1>
            {demo ? (
              <select aria-label="Rol simulado (modo demostración)" value={demoRole} onChange={(e) => setDemoRole(e.target.value as UserRole)}>
                {Object.entries(ROLE_NAMES).map(([code, name]) => <option key={code} value={code}>Demo · {name}</option>)}
              </select>
            ) : dashboard && <Badge tone="info">{ROLE_NAMES[role]}</Badge>}
            <div className="header-actions">
              {superAdmin && <button className="btn" onClick={() => go({ name: "super-admin" })}>Super Admin</button>}
              {dashboard && <>
                {coordinator && <button className="btn" onClick={() => go({ name: "notifications" })}>Alertas</button>}
                <button className="btn" onClick={() => go({ name: "admin" })}>Configuración y Roles</button>
                <button className="btn" onClick={() => go({ name: "report" })}>Exportar Reporte</button>
                <button className="btn btn-primary" onClick={() => go({ name: "ai-audit" })}>Ejecutar Validación IA</button>
              </>}
            </div>
          </header>
        )}
        {ctx.warningMessage && <div className="info-banner">{ctx.warningMessage}</div>}
        {error && !todo && !licensesOpen && (
          <div className="error-banner" role="alert">{error}<button className="link push" onClick={() => setError(null)}>Cerrar</button></div>
        )}
        {!ready && <Card title="Falta un permiso"><p>Acepta el permiso de acceso de Validador BIM en Trimble Connect para ver los datos del proyecto.</p></Card>}
        {licenseMessage && !onSuperAdmin && (
          <Card title="Este proyecto no tiene una licencia activa">
            <p>{licenseMessage}</p>
            <div className="row"><button className="btn btn-primary" onClick={() => setLicensesOpen(true)}>Contacto y Licencias</button>
              {superAdmin && <button className="btn" onClick={() => go({ name: "super-admin" })}>Super Admin</button>}</div>
          </Card>
        )}
        {ready && !dashboard && !licenseMessage && !onSuperAdmin && (
          app.busy ? <p className="muted" role="status">Cargando el proyecto…</p>
            : <div><button className="btn" onClick={() => run(loadDashboard)}>Volver a intentar</button></div>
        )}
        {onSuperAdmin && <SuperAdminPage />}
        {dashboard && <>
          {screen.name === "dashboard" && <DashboardPage data={dashboard} />}
          {screen.name === "compare" && <CompareVersionsPage />}
          {screen.name === "ai-audit" && <AiAuditPage initial={screen.item} />}
          {screen.name === "admin" && <AdminRolesPage />}
          {screen.name === "report" && <ReportPreviewPage data={dashboard} />}
          {screen.name === "history" && <ReportHistoryPage />}
          {screen.name === "report-compare" && <ReportComparePage from={screen.from} to={screen.to} />}
          {screen.name === "notifications" && <NotificationsPage />}
        </>}
        {todo && <CreateTodoModal item={todo.item} pdfFileId={todo.pdfFileId} onClose={() => { setTodo(null); setError(null); }} />}
        {licensesOpen && <ContactLicenseModal onClose={() => { setLicensesOpen(false); setError(null); }} />}
        {notice && <div className="toast" role="status">{notice}<button className="link" onClick={() => setNotice(null)}>Cerrar</button></div>}
      </div>
    </AppContext.Provider>
  );
}
