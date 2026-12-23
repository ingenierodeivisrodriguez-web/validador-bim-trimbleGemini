import express from "express";
import cors from "cors";
import { env, validateLiveEnv } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { identify } from "./middleware/identity";
import { adminRouter } from "./routes/adminRoutes";
import { compareRouter } from "./routes/compareRoutes";
import { crossCheckRouter } from "./routes/crossCheckRoutes";
import { licenseRouter, superAdminRouter, wompiWebhookRouter } from "./routes/licenseRoutes";
import { cronRouter, notificationRouter } from "./routes/notificationRoutes";
import { planningRouter } from "./routes/planningRoutes";
import { reportRouter } from "./routes/reportRoutes";
import { todoRouter } from "./routes/todoRoutes";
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

app.use("/api", wompiWebhookRouter);
app.use("/api", cronRouter);
app.use("/api", identify);
app.use("/api", licenseRouter);
app.use("/api/super-admin", superAdminRouter);
app.use("/api", adminRouter);
app.use("/api", planningRouter);
app.use("/api", todoRouter);
app.use("/api", crossCheckRouter);
app.use("/api", compareRouter);
app.use("/api", reportRouter);
app.use("/api", notificationRouter);
app.use("/api", validatorRouter);
app.use(notFoundHandler);
app.use(errorHandler);

if (!process.env.VERCEL) {
  app.listen(env.port, () => {
    console.log(
      `Validador BIM Backend escuchando en http://localhost:${env.port} (DEMO_MODE=${env.demoMode})`
    );
  });
}

export default app;
