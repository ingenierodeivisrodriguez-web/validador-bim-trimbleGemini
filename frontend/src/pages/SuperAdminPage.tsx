import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { PAYMENT_LABELS, REQUEST_LABELS } from "../components/licenseLabels";
import { Badge, Card, Confirm, Field, Kpi, Modal, PageHeader, Switch } from "../components/ui";
import { api } from "../services/apiClient";
import { formatCop, formatDate, licenseState, plural } from "../services/view";
import type { AuthorizedProject, CompanyLicense, LicenseRequest, PlanCode } from "../types";

interface Data {
  overview: { enabledProjects: number; companyPlans: number; projectPlans: number; pendingRequests: number; masterToken: { connected: boolean; rotatedAt: string | null } };
  requests: LicenseRequest[];
  licenses: CompanyLicense[];
  projects: AuthorizedProject[];
}
type Dialog =
  | { kind: "approve" | "reject"; request: LicenseRequest }
  | { kind: "license"; license: CompanyLicense | null }
  | { kind: "suspend"; license: CompanyLicense }
  | { kind: "project" };

const PLAN = { EMPRESA: "Empresa", PROYECTO: "Proyecto" };
const PlanBadge = ({ code }: { code: PlanCode }) => <Badge tone={code === "EMPRESA" ? "strong" : "info"}>{PLAN[code]}</Badge>;
const LICENSE_TONE = { ACTIVA: "ok", SUSPENDIDA: "warn", VENCIDA: "bad" } as const;
const LICENSE_NAME = { ACTIVA: "Activa", SUSPENDIDA: "Suspendida", VENCIDA: "Vencida" };
const endOfDay = (date: string) => `${date}T23:59:59-05:00`;
type Save = (path: string, method: string, body: unknown, message: string) => Promise<void>;

function LicenseModal({ license, save, onClose }: { license: CompanyLicense | null; save: Save; onClose: () => void }) {
  const { busy } = useApp();
  const originalDate = license ? formatDate(license.expiresAt).split("-").reverse().join("-") : "";
  const [company, setCompany] = useState(license?.companyName ?? "");
  const [email, setEmail] = useState(license?.contactEmail ?? "");
  const [plan, setPlan] = useState<PlanCode>(license?.planCode ?? "EMPRESA");
  const [max, setMax] = useState(license?.maxProjects ?? 5);
  const [expires, setExpires] = useState(originalDate);
  const quota = plan === "PROYECTO" ? 1 : max;
  const submit = () => license
    ? save(`/licenses/${license.id}`, "PATCH", { maxProjects: quota, ...(expires && expires !== originalDate ? { expiresAt: endOfDay(expires) } : {}) }, "Licencia actualizada.")
    : save("/licenses", "POST", { companyName: company, contactEmail: email, planCode: plan, maxProjects: quota, ...(expires ? { expiresAt: endOfDay(expires) } : {}) }, "Licencia creada.");
  return (
    <Modal title={license ? `Editar licencia de ${license.companyName}` : "Nueva licencia"} onClose={onClose} footer={<>
      <button className="btn push" onClick={onClose}>Cancelar</button>
      <button className="btn btn-primary" disabled={busy || !company.trim() || !email.trim()} onClick={submit}>Guardar licencia</button>
    </>}>
      <div className="grid-2">
        <Field label="Empresa"><input value={company} readOnly={!!license} onChange={(e) => setCompany(e.target.value)} /></Field>
        <Field label="Correo de contacto"><input type="email" value={email} readOnly={!!license} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Plan"><select value={plan} disabled={!!license} onChange={(e) => setPlan(e.target.value as PlanCode)}><option value="EMPRESA">Empresa (5 a 10 proyectos)</option><option value="PROYECTO">Proyecto (1 proyecto)</option></select></Field>
        {plan === "EMPRESA" && <Field label="Cupo de proyectos"><input type="number" min={5} max={10} value={max} onChange={(e) => setMax(Number(e.target.value))} /></Field>}
        <Field label="Vence" hint={license ? undefined : "Vacío: 12 meses desde hoy"}><input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function ProjectModal({ licenses, save, onClose }: { licenses: CompanyLicense[]; save: Save; onClose: () => void }) {
  const { busy } = useApp();
  const free = licenses.filter((l) => licenseState(l) === "ACTIVA" && l.usedProjects < l.maxProjects);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [licenseId, setLicenseId] = useState(free[0]?.id ?? "");
  const [email, setEmail] = useState("");
  return (
    <Modal title="Habilitar Proyecto" onClose={onClose} footer={<>
      <button className="btn push" onClick={onClose}>Cancelar</button>
      <button className="btn btn-primary" disabled={busy || !id.trim() || !name.trim() || !licenseId}
        onClick={() => save("/projects", "POST", { trimbleProjectId: id, projectName: name, licenseId, ...(email.trim() ? { coordinatorEmail: email } : {}) }, "Proyecto habilitado.")}>Habilitar</button>
    </>}>
      {free.length === 0 && <div className="info-banner">Ninguna licencia activa tiene cupo libre. Crea una o amplía su cupo.</div>}
      <Field label="ID del proyecto en Trimble Connect"><input value={id} onChange={(e) => setId(e.target.value)} /></Field>
      <Field label="Nombre del proyecto"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Licencia"><select value={licenseId} onChange={(e) => setLicenseId(e.target.value)}>
        {free.map((l) => <option key={l.id} value={l.id}>{l.companyName} · {l.usedProjects} / {l.maxProjects} usados</option>)}
      </select></Field>
      <Field label="Correo del Coordinador BIM (opcional)"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
    </Modal>
  );
}

export function SuperAdminPage() {
  const { run, busy, notify, setError, reload } = useApp();
  const [data, setData] = useState<Data | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");

  const load = async () => {
    const [overview, requests, licenses, projects] = await Promise.all([
      api("/super-admin/overview"), api("/super-admin/requests"), api("/super-admin/licenses"), api("/super-admin/projects"),
    ]);
    setData({ overview, requests: requests.requests, licenses: licenses.licenses, projects: projects.projects });
  };
  useEffect(() => { void run(load); }, []);
  const open = (d: Dialog) => { setError(null); setNotes(""); setDialog(d); };
  const save: Save = async (path, method, body, message) => {
    const ok = await run(async () => { await api(`/super-admin${path}`, method, body); await load(); });
    if (!ok) return;
    setDialog(null);
    notify(message);
    void reload();
  };

  const query = search.trim().toLowerCase();
  const projects = (data?.projects ?? []).filter((p) =>
    `${p.projectName} ${p.trimbleProjectId} ${p.companyName}`.toLowerCase().includes(query) && (!state || (p.isActive ? "on" : "off") === state));
  const token = data?.overview.masterToken;

  return (
    <>
      <PageHeader title="Control Global de Accesos y Proyectos" badge={<Badge tone="strong">Solo Dueño de App · Super Admin</Badge>}>
        <button className="btn btn-primary" disabled={!data} onClick={() => open({ kind: "project" })}>+ Habilitar Proyecto</button>
      </PageHeader>
      {data && token && <>
        <div className="grid-4 kpi-blue">
          <Kpi label="Proyectos habilitados" value={data.overview.enabledProjects} note={plural(data.overview.pendingRequests, "solicitud pendiente", "solicitudes pendientes")} />
          <Kpi label="Planes Empresa (5–10 proy.)" value={data.overview.companyPlans} note="Organizaciones vinculadas" />
          <Kpi label="Planes Proyecto" value={data.overview.projectPlans} note="Proyectos con usuarios ilimitados" />
          <Kpi label="Token Trimble" value={token.connected ? "Activo" : "Sin conexión"} note={token.rotatedAt ? `Renovado el ${formatDate(token.rotatedAt)}` : undefined} />
        </div>
        <div className="grid-2 grid-wide">
          <div className="stack">
            <Card title="Registro de Solicitudes y Pagos de Licencias" extra={<Badge>{data.requests.length}</Badge>}>
              <div className="table-wrap"><table>
                <thead><tr><th>Empresa / Solicitante</th><th>Proyecto</th><th>Plan</th><th>Pago / Monto</th><th>Fecha</th><th>Estado</th></tr></thead>
                <tbody>{data.requests.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.companyName}</b><br /><small className="muted path">{r.requesterEmail}</small></td>
                    <td>{r.projectName}</td>
                    <td><PlanBadge code={r.planCode} />{r.planCode === "EMPRESA" && <small className="muted"> {r.requestedProjects} proy.</small>}</td>
                    <td><span className="nowrap">{formatCop(r.amountInCents)}</span><br /><small className="muted">{r.paymentMethod === "WOMPI" ? "Wompi" : "Manual"}</small> <Badge tone={PAYMENT_LABELS[r.paymentStatus].tone}>{PAYMENT_LABELS[r.paymentStatus].text}</Badge></td>
                    <td className="nowrap">{formatDate(r.createdAt)}</td>
                    <td>{r.status !== "PENDIENTE" ? <Badge tone={REQUEST_LABELS[r.status].tone}>{REQUEST_LABELS[r.status].text}</Badge> : (
                      <div className="row">
                        <button className="btn btn-sm btn-primary" onClick={() => open({ kind: "approve", request: r })}>Aprobar</button>
                        <button className="btn btn-sm" onClick={() => open({ kind: "reject", request: r })}>Rechazar</button>
                      </div>)}
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
              {data.requests.length === 0 && <p className="muted">No hay solicitudes.</p>}
            </Card>
            <Card title="Proyectos con Acceso a la App">
              <div className="row wrap">
                <input type="search" aria-label="Buscar proyecto" placeholder="Buscar proyecto o empresa…" value={search} onChange={(e) => setSearch(e.target.value)} />
                <select aria-label="Filtrar por estado" value={state} onChange={(e) => setState(e.target.value)}><option value="">Todos los estados</option><option value="on">Con acceso</option><option value="off">Sin acceso</option></select>
              </div>
              <div className="table-wrap"><table>
                <thead><tr><th>Proyecto (ID)</th><th>Empresa</th><th>Coordinador</th><th>Usuarios</th><th>Licencia</th><th>Acceso</th></tr></thead>
                <tbody>{projects.map((p) => (
                  <tr key={p.id}>
                    <td><b>{p.projectName}</b> <PlanBadge code={p.planCode} /><br /><small className="muted path">{p.trimbleProjectId}</small></td>
                    <td>{p.companyName}</td><td className="path">{p.coordinatorEmail ?? "–"}</td><td>{p.userCount}</td>
                    <td><Badge tone={LICENSE_TONE[p.licenseStatus]}>{LICENSE_NAME[p.licenseStatus]}</Badge></td>
                    <td><Switch label={`Acceso de ${p.projectName}`} checked={p.isActive} disabled={busy}
                      onChange={(isActive) => save(`/projects/${p.id}`, "PATCH", { isActive }, isActive ? "Acceso habilitado." : "Acceso suspendido. Sus datos se conservan.")} /></td>
                  </tr>
                ))}</tbody>
              </table></div>
              {projects.length === 0 && <p className="muted">Ningún proyecto coincide.</p>}
            </Card>
          </div>
          <Card title="Licencias por Empresa" extra={<button className="btn btn-sm btn-primary" onClick={() => open({ kind: "license", license: null })}>+ Nueva licencia</button>}>
            <div className="list">
              {data.licenses.map((l) => {
                const current = licenseState(l);
                return (
                  <div key={l.id} className="license">
                    <div className="row"><b>{l.companyName}</b><PlanBadge code={l.planCode} />
                      <span className="push"><Switch label={`Licencia de ${l.companyName} activa`} checked={l.status !== "SUSPENDIDA"} disabled={busy}
                        onChange={(on) => (on ? save(`/licenses/${l.id}`, "PATCH", { status: "ACTIVA" }, "Licencia reactivada.") : open({ kind: "suspend", license: l }))} /></span></div>
                    <div className="bar-track"><div className="bar-fill fill-accent" style={{ width: `${Math.min(100, (l.usedProjects / l.maxProjects) * 100)}%` }} /></div>
                    <div className="row">
                      <small className="muted">{l.usedProjects} / {l.maxProjects} proy. usados · Vence {formatDate(l.expiresAt)}</small>
                      <span className="push row">{current !== "ACTIVA" && <Badge tone={LICENSE_TONE[current]}>{LICENSE_NAME[current]}</Badge>}
                        <button className="btn btn-sm" aria-label={`Editar licencia de ${l.companyName}`} onClick={() => open({ kind: "license", license: l })}>Editar</button></span>
                    </div>
                  </div>
                );
              })}
              {data.licenses.length === 0 && <p className="muted">No hay licencias.</p>}
            </div>
          </Card>
        </div>
        <div className="card security"><span>🔒 <b>Token OAuth2 de Trimble:</b> se guarda solo en el servidor, cambia en cada renovación y nunca llega a esta pantalla.</span>
          <Badge tone={token.connected ? "ok" : "bad"}>{token.connected ? "Conectado" : "Sin conexión"}</Badge></div>
      </>}
      {dialog?.kind === "license" && <LicenseModal license={dialog.license} save={save} onClose={() => setDialog(null)} />}
      {dialog?.kind === "project" && data && <ProjectModal licenses={data.licenses} save={save} onClose={() => setDialog(null)} />}
      {dialog?.kind === "suspend" && <Confirm title={`Suspender a ${dialog.license.companyName}`} action="Suspender licencia" onClose={() => setDialog(null)}
        onConfirm={() => save(`/licenses/${dialog.license.id}`, "PATCH", { status: "SUSPENDIDA" }, "Licencia suspendida.")}>
        {plural(dialog.license.usedProjects, "proyecto perderá", "proyectos perderán")} el acceso de inmediato. Los datos se conservan y puedes reactivarla.
      </Confirm>}
      {(dialog?.kind === "approve" || dialog?.kind === "reject") && (
        <Confirm title={`${dialog.kind === "approve" ? "Aprobar" : "Rechazar"} solicitud de ${dialog.request.companyName}`} action={dialog.kind === "approve" ? "Aprobar y habilitar" : "Rechazar solicitud"}
          onClose={() => setDialog(null)}
          onConfirm={() => save(`/requests/${dialog.request.id}/${dialog.kind}`, "POST", notes.trim() ? { notes } : {}, dialog.kind === "approve" ? "Solicitud aprobada: el proyecto ya tiene acceso." : "Solicitud rechazada.")}>
          <p>{dialog.request.projectName} · Plan {PLAN[dialog.request.planCode]} · {formatCop(dialog.request.amountInCents)} · {PAYMENT_LABELS[dialog.request.paymentStatus].text}</p>
          {dialog.kind === "approve" && dialog.request.paymentStatus !== "PAGADO" && <div className="info-banner">El pago no está confirmado por Wompi. Aprueba solo si ya verificaste que el dinero llegó.</div>}
          {dialog.request.notes && <p className="muted">Nota del solicitante: {dialog.request.notes}</p>}
          <Field label="Nota (opcional)"><textarea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </Confirm>
      )}
    </>
  );
}
