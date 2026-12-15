import express from "express";
import cors from "cors";
import { env, validateLiveEnv } from "./config/env";
import { validatorRouter } from "./routes/validatorRoutes";

const app = express();
app.use(cors());
app.use(express.json({ limit: "25mb" }));

const missingEnv = validateLiveEnv();
if (missingEnv.length > 0) {
  console.error(
    `[ERROR DE CONFIGURACIÓN] DEMO_MODE=false pero faltan variables obligatorias en .env: ${missingEnv.join(", ")}`
  );
  if (!process.env.VERCEL) {
    process.exit(1);
  }
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    demoMode: env.demoMode,
    trimbleRegion: env.trimbleRegion,
  });
});

app.use("/api", validatorRouter);

if (!process.env.VERCEL) {
  app.listen(env.port, () => {
    console.log(
      `Validador BIM Backend escuchando en http://localhost:${env.port} (DEMO_MODE=${env.demoMode})`
    );
  });
}

export default app;
