import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { DashboardResponse } from "../types/validator";

export async function generateExecutivePdfBuffer(
  data: DashboardResponse
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: "A4" });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", (err: Error) => reject(err));

    doc
      .fontSize(10)
      .fillColor("#0063a3")
      .text("TRIMBLE CONNECT · VALIDADOR BIM", { align: "left" });
    doc.moveDown(0.3);
    doc
      .fontSize(18)
      .fillColor("#1e293b")
      .text(`INFORME EJECUTIVO DE VALIDACIÓN BIM - ${data.projectName}`);
    doc
      .fontSize(10)
      .fillColor("#64748b")
      .text(
        `Fecha: ${new Date().toISOString().slice(0, 10)} · Modelo: ${data.modelName} · Emitido por: ${data.userEmail} (${data.role})`
      );

    doc.moveDown(1.2);
    doc.fontSize(13).fillColor("#1e293b").text("MÉTRICAS Y AVANCE GLOBAL");
    doc.moveDown(0.4);
    doc
      .fontSize(11)
      .fillColor("#0f172a")
      .text(
        `Avance Global: ${data.globalPercent}%   |   Arquitectura: ${data.disciplineProgress.ARQUITECTURA}%   |   Estructura: ${data.disciplineProgress.ESTRUCTURA}%   |   MEP: ${data.disciplineProgress.MEP}%`
      );

    doc.moveDown(1.2);
    doc.fontSize(13).fillColor("#1e293b").text("RESUMEN DE HALLAZGOS IA Y CALIDAD");
    doc.moveDown(0.5);

    for (const item of data.checklist) {
      const badge = item.status === "CUMPLE" ? "[CUMPLE]" : "[OBSERVACIÓN]";
      doc
        .fontSize(10.5)
        .fillColor("#0f172a")
        .text(`${badge} ${item.title} (${item.discipline})`);
      doc
        .fontSize(9.5)
        .fillColor("#475569")
        .text(
          `   ${item.description}${
            item.evidencePdfName
              ? ` · Archivo: ${item.evidencePdfName} (Pág. ${item.evidencePdfPage || 1})`
              : ""
          }`
        );
      doc.moveDown(0.4);
    }

    doc.moveDown(0.8);
    doc.fontSize(13).fillColor("#1e293b").text("ESTADO DE HITOS Y CANDADOS");
    doc.moveDown(0.4);
    for (const ms of data.milestones) {
      const lockText = ms.isGateLocked ? ` · 🔒 ${ms.lockReason || "Bloqueado"}` : "";
      doc
        .fontSize(10)
        .fillColor("#0f172a")
        .text(`• ${ms.name}: ${ms.status} (Meta ${ms.gateMinPercent}% · Vence ${ms.dueDate})${lockText}`);
    }

    doc.moveDown(2);
    doc
      .fontSize(9)
      .fillColor("#64748b")
      .text("Validado mediante Cuenta Técnica Maestra · Trimble Connect");

    doc.end();
  });
}

export async function generateExecutiveExcelBuffer(
  data: DashboardResponse
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Validador BIM - Trimble Connect";

  const summarySheet = wb.addWorksheet("Resumen Ejecutivo");
  summarySheet.addRow(["INFORME EJECUTIVO DE VALIDACIÓN BIM", data.projectName]);
  summarySheet.addRow(["Modelo Activo", data.modelName]);
  summarySheet.addRow(["Emitido por", `${data.userEmail} (${data.role})`]);
  summarySheet.addRow(["Avance Global (%)", data.globalPercent]);
  summarySheet.addRow([]);
  summarySheet.addRow(["Disciplina", "Avance (%)"]);
  summarySheet.addRow(["ARQUITECTURA", data.disciplineProgress.ARQUITECTURA]);
  summarySheet.addRow(["ESTRUCTURA", data.disciplineProgress.ESTRUCTURA]);
  summarySheet.addRow(["MEP", data.disciplineProgress.MEP]);
  summarySheet.addRow(["GENERAL", data.disciplineProgress.GENERAL]);

  const checklistSheet = wb.addWorksheet("Checklist & IA");
  checklistSheet.addRow([
    "ID",
    "Disciplina",
    "Título",
    "Origen",
    "Estado",
    "Descripción",
    "PDF Evidencia",
    "Página",
  ]);
  for (const item of data.checklist) {
    checklistSheet.addRow([
      item.id,
      item.discipline,
      item.title,
      item.sourceType,
      item.status,
      item.description,
      item.evidencePdfName || "",
      item.evidencePdfPage || "",
    ]);
  }

  const milestonesSheet = wb.addWorksheet("Hitos y Candados");
  milestonesSheet.addRow(["Hito", "Estado", "Meta (%)", "Fecha Límite", "Candado"]);
  for (const ms of data.milestones) {
    milestonesSheet.addRow([
      ms.name,
      ms.status,
      ms.gateMinPercent,
      ms.dueDate,
      ms.isGateLocked ? ms.lockReason || "Bloqueado" : "Desbloqueado",
    ]);
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
