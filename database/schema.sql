-- Esquema PostgreSQL / Supabase para Validador BIM (Trimble Connect)

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Roles de acceso por proyecto (controlados desde la cuenta técnica maestra)
CREATE TABLE IF NOT EXISTS project_user_roles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  trimble_project_id TEXT NOT NULL,
  user_email TEXT NOT NULL,
  role_code TEXT NOT NULL CHECK (
    role_code IN (
      'COORDINADOR_BIM',
      'DISENADOR_ARQ',
      'DISENADOR_EST',
      'DISENADOR_MEP',
      'LECTOR_GERENCIA'
    )
  ),
  assigned_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trimble_project_id, user_email)
);

-- 2. Hitos del proyecto (Línea de tiempo + Candado de calidad Stage-Gate)
CREATE TABLE IF NOT EXISTS milestones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  trimble_project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('COMPLETADO', 'EN_CURSO', 'PENDIENTE')),
  gate_min_percent INT NOT NULL DEFAULT 90,
  due_date DATE NOT NULL,
  approved_by TEXT,
  approved_at TIMESTAMPTZ
);

-- 3. Ítems del Checklist de validación (Manual + Cruce IA)
CREATE TABLE IF NOT EXISTS checklist_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  trimble_project_id TEXT NOT NULL,
  discipline TEXT NOT NULL CHECK (discipline IN ('ARQUITECTURA', 'ESTRUCTURA', 'MEP', 'GENERAL')),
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

-- 4. Detección de cambios entre versiones de modelos BIM
CREATE TABLE IF NOT EXISTS model_changes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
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

-- 5. Registro de auditoría de acciones (quién aprobó o cambió qué)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  trimble_project_id TEXT NOT NULL,
  user_email TEXT NOT NULL,
  action TEXT NOT NULL,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
