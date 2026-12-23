import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { FolderSelect, useProjectFolders } from "../components/FolderSelect";
import { Badge, Card, Check, Confirm, Field, Modal, PageHeader, Switch } from "../components/ui";
import { api } from "../services/apiClient";
import { ROLE_NAMES } from "../services/view";
import type { AdminData, AdminDiscipline, ProjectUser, UserRole } from "../types";

const EMPTY: AdminDiscipline = {
  code: "", name: "", weight: 1, isCritical: false, isActive: true, modelFolderPath: null, docsFolderPath: null, aiEnabled: true,
};

function DisciplineModal({ initial, base, onSaved, onClose, onDelete }: {
  initial: AdminDiscipline | null; base: string; onSaved: () => Promise<void>; onClose: () => void; onDelete: () => void;
}) {
  const { run, busy } = useApp();
  const [form, setForm] = useState(initial ?? EMPTY);
  const folders = useProjectFolders();
  const automatic = (root: string) => (initial ? undefined : `Automática: /${root}/${form.code.trim() || "CÓDIGO"}`);
  const set = (changes: Partial<AdminDiscipline>) => setForm((f) => ({ ...f, ...changes }));
  const save = async () => {
    const { code, name, weight, isCritical, isActive, aiEnabled, modelFolderPath, docsFolderPath } = form;
    const body = {
      name, weight, isCritical, isActive, aiEnabled,
      ...(modelFolderPath ? { modelFolderPath } : {}), ...(docsFolderPath ? { docsFolderPath } : {}),
    };
    const ok = await run(async () => {
      if (initial) await api(`${base}/disciplines/${encodeURIComponent(code)}`, "PATCH", body);
      else await api(`${base}/disciplines`, "POST", { code, ...body });
      await onSaved();
    });
    if (ok) onClose();
  };
  return (
    <Modal title={initial ? `Editar ${initial.name}` : "Nueva disciplina"} onClose={onClose} footer={<>
      {initial && <button className="btn btn-danger" onClick={onDelete}>Borrar</button>}
      <button className="btn push" onClick={onClose}>Cancelar</button>
      <button className="btn btn-primary" disabled={busy || !form.code.trim() || !form.name.trim() || !(form.weight > 0)} onClick={save}>Guardar</button>
    </>}>
      <div className="grid-2">
        <Field label="Código" hint={initial ? "No se puede cambiar" : "Ej.: ACUSTICA"}>
          <input value={form.code} readOnly={!!initial} onChange={(e) => set({ code: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Nombre"><input value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Peso en el avance global">
          <input type="number" min={0.1} step={0.1} value={form.weight} onChange={(e) => set({ weight: Number(e.target.value) })} />
        </Field>
        <div />
        <FolderSelect label="Carpeta de modelos 3D" value={form.modelFolderPath ?? ""} emptyLabel={automatic("M3D")}
          folders={folders} onChange={(modelFolderPath) => set({ modelFolderPath })} />
        <FolderSelect label="Carpeta de planos PDF" value={form.docsFolderPath ?? ""} emptyLabel={automatic("PDF")}
          folders={folders} onChange={(docsFolderPath) => set({ docsFolderPath })} />
      </div>
      <div className="stack" style={{ gap: 8, marginTop: 12 }}>
        <Check label="Es crítica: puede bloquear un hito" checked={form.isCritical} onChange={(isCritical) => set({ isCritical })} />
        <Check label="Activa en el proyecto" checked={form.isActive} onChange={(isActive) => set({ isActive })} />
        <Check label="Incluir en el cruce con IA" checked={form.aiEnabled} onChange={(aiEnabled) => set({ aiEnabled })} />
      </div>
    </Modal>
  );
}

function UserModal({ initial, disciplines, base, onSaved, onClose }: {
  initial: ProjectUser | null; disciplines: AdminDiscipline[]; base: string; onSaved: () => Promise<void>; onClose: () => void;
}) {
  const { run, busy } = useApp();
  const [email, setEmail] = useState(initial?.user_email ?? "");
  const [role, setRole] = useState<UserRole>(initial?.role_code ?? "DISENADOR");
  const [allowed, setAllowed] = useState<string[]>(initial?.allowed_disciplines ?? []);
  const save = async () => {
    const body = { role_code: role, allowed_disciplines: role === "DISENADOR" ? allowed : [] };
    const ok = await run(async () => {
      if (initial) await api(`${base}/roles/${initial.id}`, "PATCH", body);
      else await api(`${base}/roles`, "POST", { user_email: email, ...body });
      await onSaved();
    });
    if (ok) onClose();
  };
  return (
    <Modal title={initial ? "Editar permisos" : "Agregar usuario"} onClose={onClose} footer={<>
      <button className="btn push" onClick={onClose}>Cancelar</button>
      <button className="btn btn-primary" disabled={busy || !email.trim() || (role === "DISENADOR" && allowed.length === 0)} onClick={save}>Guardar</button>
    </>}>
      <Field label="Correo de Trimble"><input type="email" value={email} readOnly={!!initial} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Rol">
        <select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
          {Object.entries(ROLE_NAMES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </Field>
      {role === "DISENADOR" && (
        <fieldset>
          <legend>Disciplinas que puede editar</legend>
          <div className="grid-2 tight">
            {disciplines.map((d) => (
              <Check key={d.code} label={d.name} checked={allowed.includes(d.code)}
                onChange={(on) => setAllowed((list) => (on ? [...list, d.code] : list.filter((c) => c !== d.code)))} />
            ))}
          </div>
        </fieldset>
      )}
    </Modal>
  );
}

export function AdminRolesPage() {
  const { ctx, role, run, busy, notify, reload, openLicenses } = useApp();
  const [data, setData] = useState<AdminData | null>(null);
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [discipline, setDiscipline] = useState<AdminDiscipline | "new" | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [user, setUser] = useState<ProjectUser | "new" | null>(null);
  const [deleting, setDeleting] = useState<AdminDiscipline | null>(null);
  const base = `/admin/${encodeURIComponent(ctx.projectId)}`;
  const canEdit = role === "COORDINADOR_BIM";

  const load = async () => setData(await api<AdminData>(base));
  const refresh = async () => { await load(); await reload(); };
  useEffect(() => { void run(load); }, [base]);

  const query = search.trim().toLowerCase();
  const found = (data?.disciplines ?? []).filter((d) => `${d.code} ${d.name}`.toLowerCase().includes(query));
  const rows = showAll || query ? found : found.slice(0, 6);
  const nameOf = (code: string) => data?.disciplines.find((d) => d.code === code)?.name ?? code;
  const patchDiscipline = (d: AdminDiscipline, changes: Partial<AdminDiscipline>) =>
    run(async () => { await api(`${base}/disciplines/${encodeURIComponent(d.code)}`, "PATCH", changes); await refresh(); });
  const patchUser = (u: ProjectUser, is_active: boolean) =>
    run(async () => { await api(`${base}/roles/${u.id}`, "PATCH", { is_active }); await refresh(); });
  const remove = async (d: AdminDiscipline) => {
    if (await run(async () => { await api(`${base}/disciplines/${encodeURIComponent(d.code)}`, "DELETE"); await refresh(); })) {
      notify(`${d.name} se borró.`);
    }
    setDeleting(null);
  };

  const loadInitial = async () => {
    const ok = await run(async () => { await api(`${base}/disciplines/initial`, "POST"); await refresh(); });
    if (ok) notify("Disciplinas iniciales cargadas.");
    setLoadingInitial(false);
  };

  return (
    <>
      <PageHeader title="Configuración y Roles" badge={data && <Badge tone="ok">Cuenta Técnica Maestra · {data.masterAccountStatus}</Badge>}>
        {canEdit && (
          <button className="btn" disabled={busy} onClick={() => run(async () => notify((await api(`${base}/test-master-connection`)).message))}>
            Probar conexión
          </button>
        )}
        <button className="btn btn-primary" onClick={openLicenses}>Contacto y Licencias</button>
      </PageHeader>
      {!canEdit && <div className="info-banner">Solo el Coordinador BIM puede cambiar esta configuración.</div>}
      {data && (
        <div className="grid-2 grid-wide">
          <Card title={`Disciplinas y Carpetas IA (${data.disciplines.length})`}
            extra={canEdit && <div className="row wrap">
              {data.missingDisciplines.length > 0 && (
                <button className="btn btn-sm" onClick={() => setLoadingInitial(true)}>Cargar lista inicial ({data.missingDisciplines.length})</button>
              )}
              <button className="btn btn-sm btn-primary" onClick={() => setDiscipline("new")}>+ Nueva disciplina</button>
            </div>}>
            <input type="search" aria-label="Buscar disciplina" placeholder="Buscar disciplina…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="table-wrap">
              <table>
                <thead><tr><th>Disciplina</th><th>Peso</th><th>Carpeta 3D</th><th>Carpeta PDF</th><th>IA activa</th>{canEdit && <th />}</tr></thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.code}>
                      <td>
                        <b>{d.name}</b> {d.isCritical && <Badge tone="bad">Crítica</Badge>} {!d.isActive && <Badge>Inactiva</Badge>}
                        <br /><small className="muted">{d.code}</small>
                      </td>
                      <td>{d.weight}</td>
                      <td className="path">{d.modelFolderPath ?? "–"}</td>
                      <td className="path">{d.docsFolderPath ?? "–"}</td>
                      <td><Switch label={`IA activa en ${d.name}`} checked={d.aiEnabled} disabled={!canEdit || busy} onChange={(aiEnabled) => patchDiscipline(d, { aiEnabled })} /></td>
                      {canEdit && <td><button className="btn btn-sm" aria-label={`Editar ${d.name}`} onClick={() => setDiscipline(d)}>Editar</button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row">
              <span className="muted">Mostrando {rows.length} de {found.length}</span>
              {!query && found.length > 6 && <button className="btn btn-sm push" onClick={() => setShowAll((s) => !s)}>{showAll ? "Ver menos" : "Ver todas"}</button>}
            </div>
          </Card>
          <Card title="Usuarios y Permisos" extra={canEdit && <button className="btn btn-sm btn-primary" onClick={() => setUser("new")}>+ Agregar usuario</button>}>
            <div className="list">
              {data.roles.map((u) => (
                <div key={u.id} className="list-row">
                  <div className="grow">
                    <h3 className="path">{u.user_email}</h3>
                    <div className="chips">
                      <Badge tone="info">{ROLE_NAMES[u.role_code]}</Badge>
                      {u.role_code === "DISENADOR" && u.allowed_disciplines.map((c) => <Badge key={c}>{nameOf(c)}</Badge>)}
                      {!u.is_active && <Badge tone="warn">Sin acceso</Badge>}
                    </div>
                  </div>
                  {canEdit && <div className="row">
                    <button className="btn btn-sm" aria-label={`Editar ${u.user_email}`} onClick={() => setUser(u)}>Editar</button>
                    <Switch label={`Acceso de ${u.user_email}`} checked={u.is_active} disabled={busy} onChange={(on) => patchUser(u, on)} />
                  </div>}
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
      {discipline && !deleting && (
        <DisciplineModal initial={discipline === "new" ? null : discipline} base={base} onSaved={refresh}
          onClose={() => setDiscipline(null)}
          onDelete={() => { if (discipline !== "new") setDeleting(discipline); setDiscipline(null); }} />
      )}
      {user && data && <UserModal initial={user === "new" ? null : user} disciplines={data.disciplines} base={base} onSaved={refresh} onClose={() => setUser(null)} />}
      {loadingInitial && data && (
        <Confirm title="Cargar disciplinas iniciales" action="Cargar" onClose={() => setLoadingInitial(false)} onConfirm={loadInitial}>
          Se agregan: {data.missingDisciplines.map((d) => d.name).join(", ")}. Las que ya tienes no cambian.
          Después puedes ajustar el peso, las carpetas y cuáles son críticas.
        </Confirm>
      )}
      {deleting && (
        <Confirm title={`Borrar ${deleting.name}`} action="Borrar disciplina" onClose={() => setDeleting(null)} onConfirm={() => remove(deleting)}>
          Se borra la disciplina y su regla de carpetas. No se puede deshacer. Si ya tiene ítems en el checklist, no se borra: desactívala.
        </Confirm>
      )}
    </>
  );
}
