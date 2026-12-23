-- Esquema PostgreSQL (Neon / Supabase) para Validador BIM (Trimble Connect)
-- Se puede ejecutar varias veces sin perder datos: crea lo que falta y amplía
-- las tablas de la versión anterior (3 disciplinas fijas).

BEGIN;

-- 1. Licencias por empresa. PROYECTO = 1 proyecto; EMPRESA = 5 a 10 proyectos.
CREATE TABLE IF NOT EXISTS company_licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  plan_code TEXT NOT NULL CHECK (plan_code IN ('PROYECTO', 'EMPRESA')),
  max_projects INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVA' CHECK (status IN ('ACTIVA', 'SUSPENDIDA', 'VENCIDA')),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT company_licenses_plan_quota CHECK (
    (plan_code = 'PROYECTO' AND max_projects = 1)
    OR (plan_code = 'EMPRESA' AND max_projects BETWEEN 5 AND 10)
  ),
  CONSTRAINT company_licenses_dates CHECK (expires_at > starts_at)
);

-- 2. Proyectos de Trimble habilitados para usar la app
CREATE TABLE IF NOT EXISTS authorized_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL UNIQUE,
  project_name TEXT NOT NULL,
  license_id UUID NOT NULL REFERENCES company_licenses(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  authorized_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_authorized_projects_license ON authorized_projects (license_id);

-- 3. Solicitudes de licencia (pago con Wompi o manual)
CREATE TABLE IF NOT EXISTS license_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  requester_email TEXT NOT NULL,
  plan_code TEXT NOT NULL CHECK (plan_code IN ('PROYECTO', 'EMPRESA')),
  requested_projects INT NOT NULL DEFAULT 1 CHECK (requested_projects BETWEEN 1 AND 10),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('WOMPI', 'MANUAL')),
  amount_in_cents BIGINT NOT NULL CHECK (amount_in_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'COP' CHECK (currency = 'COP'),
  status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'APROBADA', 'RECHAZADA')),
  payment_status TEXT NOT NULL DEFAULT 'SIN_PAGO'
    CHECK (payment_status IN ('SIN_PAGO', 'POR_VERIFICAR', 'PAGADO', 'FALLIDO')),
  payment_reference TEXT NOT NULL UNIQUE,
  wompi_transaction_id TEXT UNIQUE,
  license_id UUID REFERENCES company_licenses(id) ON DELETE RESTRICT,
  notes TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_license_requests_status ON license_requests (status, created_at DESC);

-- 4. Disciplinas del proyecto (sin lista fija)
CREATE TABLE IF NOT EXISTS project_disciplines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  weight NUMERIC(6,2) NOT NULL DEFAULT 1 CHECK (weight > 0),
  is_critical BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trimble_project_id, code)
);

-- 5. Roles de acceso por proyecto
CREATE TABLE IF NOT EXISTS project_user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  user_email TEXT NOT NULL,
  role_code TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trimble_project_id, user_email)
);
ALTER TABLE project_user_roles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
-- Códigos de project_disciplines que el usuario puede editar
ALTER TABLE project_user_roles ADD COLUMN IF NOT EXISTS allowed_disciplines TEXT[] NOT NULL DEFAULT '{}';
-- Los tres roles de diseñador anteriores pasan a DISENADOR con su disciplina
ALTER TABLE project_user_roles DROP CONSTRAINT IF EXISTS project_user_roles_role_code_check;
UPDATE project_user_roles
SET allowed_disciplines = CASE role_code
      WHEN 'DISENADOR_ARQ' THEN ARRAY['ARQUITECTURA']
      WHEN 'DISENADOR_EST' THEN ARRAY['ESTRUCTURA']
      ELSE ARRAY['MEP']
    END,
    role_code = 'DISENADOR'
WHERE role_code IN ('DISENADOR_ARQ', 'DISENADOR_EST', 'DISENADOR_MEP');
ALTER TABLE project_user_roles ADD CONSTRAINT project_user_roles_role_code_check
  CHECK (role_code IN ('COORDINADOR_BIM', 'DISENADOR', 'LECTOR_GERENCIA'));

-- 6. Carpetas /M3D y /PDF por disciplina para el cruce con IA
CREATE TABLE IF NOT EXISTS ai_folder_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  discipline TEXT NOT NULL,
  model_folder_path TEXT NOT NULL,
  docs_folder_path TEXT NOT NULL,
  model_folder_id TEXT,
  docs_folder_id TEXT,
  ai_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trimble_project_id, discipline),
  FOREIGN KEY (trimble_project_id, discipline)
    REFERENCES project_disciplines (trimble_project_id, code) ON UPDATE CASCADE ON DELETE RESTRICT
);

-- 7. Hitos del proyecto (línea de tiempo + candado de calidad Stage-Gate)
CREATE TABLE IF NOT EXISTS milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('COMPLETADO', 'EN_CURSO', 'PENDIENTE')),
  gate_min_percent INT NOT NULL DEFAULT 90,
  due_date DATE NOT NULL,
  approved_by TEXT,
  approved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones (trimble_project_id, sort_order);

-- 8. Ítems del checklist de validación
CREATE TABLE IF NOT EXISTS checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  discipline TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  source_type TEXT NOT NULL CHECK (source_type IN ('MANUAL', 'IA_CRUCE', 'CLASH')),
  status TEXT NOT NULL CHECK (status IN ('CUMPLE', 'OBSERVACION', 'PENDIENTE')),
  weight INT NOT NULL DEFAULT 1,
  evidence_pdf_name TEXT,
  evidence_pdf_page INT,
  linked_element_id TEXT,
  linked_todo_id TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- La versión anterior solo admitía ARQUITECTURA, ESTRUCTURA, MEP y GENERAL
ALTER TABLE checklist_items DROP CONSTRAINT IF EXISTS checklist_items_discipline_check;
-- Avance D (DISENO_PDF) o M (MODELO_BIM). Vacío = ítem anterior sin clasificar.
ALTER TABLE checklist_items ADD COLUMN IF NOT EXISTS validation_scope TEXT
  CHECK (validation_scope IN ('DISENO_PDF', 'MODELO_BIM'));
CREATE INDEX IF NOT EXISTS idx_checklist_project ON checklist_items (trimble_project_id, discipline);

-- Registra las disciplinas que ya usaban los ítems existentes antes de exigir la relación
INSERT INTO project_disciplines (trimble_project_id, code, name)
SELECT DISTINCT trimble_project_id, discipline, INITCAP(REPLACE(discipline, '_', ' '))
FROM checklist_items
ON CONFLICT (trimble_project_id, code) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'checklist_items_discipline_fk' AND conrelid = 'checklist_items'::regclass
  ) THEN
    ALTER TABLE checklist_items ADD CONSTRAINT checklist_items_discipline_fk
      FOREIGN KEY (trimble_project_id, discipline)
      REFERENCES project_disciplines (trimble_project_id, code) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

-- 9. Cambios entre versiones de modelos BIM
CREATE TABLE IF NOT EXISTS model_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  from_version TEXT NOT NULL,
  to_version TEXT NOT NULL,
  element_id TEXT NOT NULL,
  element_name TEXT NOT NULL,
  category TEXT,
  change_type TEXT NOT NULL CHECK (change_type IN ('AGREGADO', 'MODIFICADO', 'PARAMETRO', 'ELIMINADO')),
  detail_summary TEXT NOT NULL,
  previous_value TEXT,
  new_value TEXT,
  revalidated BOOLEAN NOT NULL DEFAULT FALSE,
  revalidated_by TEXT,
  revalidated_at TIMESTAMPTZ
);
ALTER TABLE model_changes ADD COLUMN IF NOT EXISTS discipline TEXT;
-- Lista de propiedades del elemento: [{ group, name, previous, current }]
ALTER TABLE model_changes ADD COLUMN IF NOT EXISTS properties JSONB NOT NULL DEFAULT '[]'::jsonb;
-- Archivo de Trimble comparado (vacío en los cambios anteriores a esta versión)
ALTER TABLE model_changes ADD COLUMN IF NOT EXISTS model_file_id TEXT;
ALTER TABLE model_changes ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_model_changes_project ON model_changes (trimble_project_id, created_at DESC);

-- 10. Alertas de validación del tablero
CREATE TABLE IF NOT EXISTS validation_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  discipline TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'success', 'warning', 'danger')),
  message TEXT NOT NULL,
  target_type TEXT CHECK (target_type IN ('CHECKLIST', 'PDF', 'TIMELINE', 'COMPARE')),
  target_id TEXT,
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_by TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_validation_alerts_project ON validation_alerts (trimble_project_id, is_resolved);

-- 11. Cortes históricos. La brecha D - M se calcula sola.
CREATE TABLE IF NOT EXISTS report_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  label TEXT NOT NULL,
  cut_date DATE NOT NULL,
  global_percent NUMERIC(5,2) NOT NULL CHECK (global_percent BETWEEN 0 AND 100),
  design_percent NUMERIC(5,2) CHECK (design_percent BETWEEN 0 AND 100),
  model_percent NUMERIC(5,2) CHECK (model_percent BETWEEN 0 AND 100),
  gap_percent NUMERIC(6,2) GENERATED ALWAYS AS (design_percent - model_percent) STORED,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Meta vigente ese día: el siguiente hito sin completar
ALTER TABLE report_snapshots ADD COLUMN IF NOT EXISTS goal_name TEXT;
ALTER TABLE report_snapshots ADD COLUMN IF NOT EXISTS goal_date DATE;
ALTER TABLE report_snapshots ADD COLUMN IF NOT EXISTS goal_percent NUMERIC(5,2);
-- Informe completo de ese día, para volver a sacar su PDF o Excel
ALTER TABLE report_snapshots ADD COLUMN IF NOT EXISTS report JSONB;
-- Un corte por proyecto y día
CREATE UNIQUE INDEX IF NOT EXISTS idx_report_snapshots_day ON report_snapshots (trimble_project_id, cut_date);

-- 12. Detalle del corte por disciplina. Guarda el nombre para no alterar cortes viejos.
CREATE TABLE IF NOT EXISTS report_snapshot_disciplines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id UUID NOT NULL REFERENCES report_snapshots(id) ON DELETE CASCADE,
  discipline_code TEXT NOT NULL,
  discipline_name TEXT NOT NULL,
  progress_percent NUMERIC(5,2) NOT NULL CHECK (progress_percent BETWEEN 0 AND 100),
  design_percent NUMERIC(5,2) CHECK (design_percent BETWEEN 0 AND 100),
  model_percent NUMERIC(5,2) CHECK (model_percent BETWEEN 0 AND 100),
  gap_percent NUMERIC(6,2) GENERATED ALWAYS AS (design_percent - model_percent) STORED,
  UNIQUE (snapshot_id, discipline_code)
);
-- Una disciplina sin ítems no tiene avance: vacío, no 0 %
ALTER TABLE report_snapshot_disciplines ALTER COLUMN progress_percent DROP NOT NULL;

-- 13. Reglas de alertas programables
CREATE TABLE IF NOT EXISTS notification_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('GMAIL', 'WEBHOOK', 'TODO')),
  event_type TEXT NOT NULL,
  conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
  recipients TEXT[] NOT NULL DEFAULT '{}',
  webhook_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (channel <> 'WEBHOOK' OR webhook_url IS NOT NULL)
);
-- Días en que se revisa: 1 = lunes ... 7 = domingo
ALTER TABLE notification_rules ADD COLUMN IF NOT EXISTS weekdays SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}';
CREATE INDEX IF NOT EXISTS idx_notification_rules_active ON notification_rules (is_active, trimble_project_id);

-- 14. Registro de envíos
CREATE TABLE IF NOT EXISTS notification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID REFERENCES notification_rules(id) ON DELETE SET NULL,
  trimble_project_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('GMAIL', 'WEBHOOK', 'TODO')),
  recipient TEXT,
  status TEXT NOT NULL CHECK (status IN ('ENVIADO', 'ERROR')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Huella del contenido, para no repetir el mismo aviso al mismo destinatario
ALTER TABLE notification_logs ADD COLUMN IF NOT EXISTS subject TEXT;
ALTER TABLE notification_logs ADD COLUMN IF NOT EXISTS fingerprint TEXT;
CREATE INDEX IF NOT EXISTS idx_notification_logs_rule ON notification_logs (rule_id, recipient, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_logs_project ON notification_logs (trimble_project_id, created_at DESC);

-- 15. Registro de auditoría (quién aprobó o cambió qué)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trimble_project_id TEXT,
  user_email TEXT NOT NULL,
  action TEXT NOT NULL,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Las acciones del Super Admin sobre licencias no pertenecen a un proyecto
ALTER TABLE audit_logs ALTER COLUMN trimble_project_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_audit_logs_project ON audit_logs (trimble_project_id, created_at DESC);

-- 16. Token OAuth2 de la Cuenta Técnica Maestra (rotativo). Solo lo lee el backend.
CREATE TABLE IF NOT EXISTS oauth_tokens (
  provider TEXT PRIMARY KEY,
  refresh_token TEXT NOT NULL,
  -- Huella del token puesto en Vercel: si cambia, se empieza de nuevo con el nuevo
  seed_fingerprint TEXT NOT NULL,
  access_token TEXT,
  access_token_expires_at TIMESTAMPTZ,
  rotated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- En Supabase, sin RLS estas tablas quedarían expuestas en su API pública. El
-- backend se conecta como dueño de las tablas, así que no necesita políticas.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'company_licenses', 'authorized_projects', 'license_requests', 'project_disciplines',
    'project_user_roles', 'ai_folder_rules', 'milestones', 'checklist_items', 'model_changes',
    'validation_alerts', 'report_snapshots', 'report_snapshot_disciplines',
    'notification_rules', 'notification_logs', 'audit_logs', 'oauth_tokens'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

COMMIT;
