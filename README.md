# Validador BIM - Extensión para Trimble Connect

Extensión de proyecto para instalar en el menú lateral principal de **Trimble Connect Web**, con arquitectura **Node.js + TypeScript**, base de datos **PostgreSQL / Supabase** e inteligencia artificial con **Google Gemini**.

## Estructura del proyecto

- `frontend/`: La extensión visual que se carga dentro de Trimble Connect (`manifest.json`, tablero de avance, checklist, minivisor 3D, comparador de versiones y línea de tiempo de hitos).
- `backend/`: El servidor API que protege las credenciales de la **Cuenta Técnica Maestra**, gestiona los permisos por rol, ejecuta el cruce de planos PDF vs. modelo 3D con Gemini y guarda el historial en PostgreSQL.
- `database/schema.sql`: Script para crear todas las tablas necesarias en PostgreSQL o Supabase.

## Cómo probarlo paso a paso (Guía rápida)

### 1. Base de datos (PostgreSQL / Supabase)
1. Crea un proyecto gratuito en Supabase (o usa tu servidor PostgreSQL).
2. Abre el editor SQL y ejecuta el contenido completo de `database/schema.sql`.
3. Copia la URL de conexión (`DATABASE_URL`).

### 2. Configurar el Backend (Cuenta Técnica Maestra + Gemini)
```bash
cd backend
cp .env.example .env
# Edita .env con tus llaves reales (o deja DEMO_MODE=true para probar sin llaves)
npm install
npm run dev
```

### 3. Configurar el Frontend (Extensión Trimble Connect)
```bash
cd frontend
npm install
npm run dev
```

### 4. Instalar en el menú principal de Trimble Connect
1. Publica el `frontend` en una URL con HTTPS (por ejemplo Vercel, Netlify o tu servidor corporativo).
2. En Trimble Connect Web, ve a **Configuraciones > Extensiones > Agregar extensión personalizada**.
3. Pega la URL donde quedó alojado tu archivo `manifest.json` (por ejemplo: `https://tu-dominio.com/manifest.json`).
4. Activa el permiso y verás **Validador BIM** en el menú izquierdo principal.

## Notas importantes de transparencia técnica
- **Cuenta Técnica Maestra:** Se configura mediante OAuth2 (`TRIMBLE_TECH_ACCOUNT_REFRESH_TOKEN`) en el archivo `.env` del backend. Nunca pongas esa llave en el `frontend`.
- **Modo Comparación 3D y Minivisor:** En el código del frontend se usa `trimble-connect-workspace-api`. La carga del visor 3D embebido dentro de una extensión de menú lateral depende de los permisos de iframe/token de tu proyecto en Trimble Connect; si el navegador bloquea el iframe por políticas de Trimble, el botón de **Enfocar en Visor 3D** abre/sincroniza directamente el visor oficial del proyecto.
