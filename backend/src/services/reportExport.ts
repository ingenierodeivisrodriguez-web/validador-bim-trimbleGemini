import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { PaceStatus, ReportData, ReportSection, Snapshot, Trend } from "../types/report";
import { CheckStatus, MilestoneItem } from "../types/validator";
import { compareSnapshots, displayDate } from "./reportSnapshots";

export interface ReportInput {
  data: ReportData;
  sections: Set<ReportSection>;
  /** Cortes hasta la fecha del informe, del más reciente al más antiguo. */
  history: Snapshot[];
}

const pct = (n: number | null) => (n === null ? "sin ítems" : `${n}%`);
const points = (n: number | null) => (n === null ? "-" : `${n > 0 ? "+" : ""}${n} pts`);
const pace = (t: Trend) => (t.pacePerWeek === null ? "-" : `${t.pacePerWeek} pts/sem`);

const CHECK_LABEL: Record<CheckStatus, string> = { CUMPLE: "Cumple", OBSERVACION: "Observación", PENDIENTE: "Pendiente" };
const MILESTONE_LABEL: Record<MilestoneItem["status"], string> = {
  COMPLETADO: "Completado", EN_CURSO: "En curso", PENDIENTE: "Pendiente",
};
const SOURCE_LABEL = { MANUAL: "Manual", IA_CRUCE: "Cruce IA", CLASH: "Interferencia" };
const PACE_LABEL: Record<PaceStatus, string> = {
  LOGRADA: "Meta lograda", CUMPLE: "Cumple", AJUSTE: "Requiere ajuste", BAJO: "Ritmo bajo", VENCIDA: "Meta vencida",
};
const paceStatus = (t: Trend) => (t.status ? PACE_LABEL[t.status] : "-");

const openFirst: CheckStatus[] = ["OBSERVACION", "PENDIENTE", "CUMPLE"];
const sortedChecklist = (data: ReportData) =>
  [...data.checklist].sort((a, b) => openFirst.indexOf(a.status) - openFirst.indexOf(b.status));
const disciplineName = (data: ReportData, code: string) => data.disciplines.find((d) => d.code === code)?.name ?? code;

/** Hito en curso y disciplinas por debajo de su mínimo. */
function summary(data: ReportData) {
  const active = data.milestones.find((m) => m.status !== "COMPLETADO");
  const evaluated = data.disciplines.filter((d) => d.percent !== null);
  return {
    active,
    atRisk: active ? evaluated.filter((d) => d.percent! < active.gateMinPercent).length : 0,
    openAi: data.checklist.filter((c) => c.sourceType === "IA_CRUCE" && c.status !== "CUMPLE").length,
  };
}

// ---------------------------------------------------------------- PDF

const COLOR = {
  design: "#1E4E8C", model: "#2563EB", ink: "#1e293b", muted: "#64748b", line: "#dbe2ea", track: "#e8ecf2",
  ok: "#0f8a5f", warn: "#c2571b",
};
const MARGIN = 48;
const WIDTH = 595.28 - MARGIN * 2;
const BOTTOM = 841.89 - 60;
const MAX_CHANGES = 200;

/** Las fuentes estándar del PDF solo traen el alfabeto de Windows-1252. */
const pdfText = (value: string) =>
  value
    .replace(/→/g, "->").replace(/≤/g, "<=").replace(/≥/g, ">=")
    .replace(/[^\n\x20-\x7e\xa0-\xff–—‘’“”•…€]/g, "?");

interface Column {
  title: string;
  width: number;
  align?: "left" | "right";
}
type Cell = string | { text: string; color: string };

class PdfReport {
  readonly doc = new PDFDocument({ size: "A4", margin: MARGIN, bufferPages: true });
  y = MARGIN;

  ensure(height: number) {
    if (this.y + height <= BOTTOM) return;
    this.doc.addPage();
    this.y = MARGIN;
  }

  write(value: string, x: number, y: number, width: number, size: number, color: string, options: { bold?: boolean; align?: "left" | "right" | "center" } = {}) {
    this.doc.font(options.bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor(color)
      .text(pdfText(value), x, y, { width, align: options.align ?? "left" });
  }

  paragraph(value: string, size = 10, color = COLOR.muted) {
    this.doc.font("Helvetica").fontSize(size);
    const height = this.doc.heightOfString(pdfText(value), { width: WIDTH });
    this.ensure(height);
    this.write(value, MARGIN, this.y, WIDTH, size, color);
    this.y += height + 6;
  }

  /** `keep` is the height that must stay on the same page as the title. */
  section(title: string, keep = 60) {
    this.y += 12;
    this.ensure(24 + keep);
    this.write(title, MARGIN, this.y, WIDTH, 13, COLOR.ink, { bold: true });
    this.y += 22;
  }

  table(columns: Column[], rows: Cell[][]) {
    const header = () => {
      this.doc.rect(MARGIN, this.y, WIDTH, 18).fill("#eef2f7");
      let x = MARGIN;
      for (const c of columns) {
        this.write(c.title, x + 5, this.y + 5, c.width - 10, 8.5, COLOR.ink, { bold: true, align: c.align });
        x += c.width;
      }
      this.y += 18;
    };
    this.ensure(40);
    header();
    for (const row of rows) {
      const cells = row.map((cell) => (typeof cell === "string" ? { text: cell, color: COLOR.ink } : cell));
      this.doc.font("Helvetica").fontSize(8.5);
      const heights = cells.map((cell, i) => this.doc.heightOfString(pdfText(cell.text) || " ", { width: columns[i].width - 10 }));
      const height = Math.min(Math.max(...heights) + 9, BOTTOM - MARGIN - 20);
      if (this.y + height > BOTTOM) {
        this.doc.addPage();
        this.y = MARGIN;
        header();
      }
      let x = MARGIN;
      cells.forEach((cell, i) => {
        this.write(cell.text, x + 5, this.y + 5, columns[i].width - 10, 8.5, cell.color, { align: columns[i].align });
        x += columns[i].width;
      });
      this.y += height;
      this.doc.moveTo(MARGIN, this.y).lineTo(MARGIN + WIDTH, this.y).lineWidth(0.5).strokeColor(COLOR.line).stroke();
    }
    this.y += 8;
  }

  async finish(footer: string): Promise<Buffer> {
    const { count } = this.doc.bufferedPageRange();
    for (let i = 0; i < count; i++) {
      this.doc.switchToPage(i);
      // Without this pdfkit adds a page when writing in the bottom margin
      this.doc.page.margins.bottom = 0;
      this.write(footer, MARGIN, 802, WIDTH - 90, 8, COLOR.muted);
      this.write(`Página ${i + 1} de ${count}`, MARGIN + WIDTH - 90, 802, 90, 8, COLOR.muted, { align: "right" });
    }
    const chunks: Buffer[] = [];
    return new Promise((resolve, reject) => {
      this.doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      this.doc.on("end", () => resolve(Buffer.concat(chunks)));
      this.doc.on("error", reject);
      this.doc.end();
    });
  }
}

function summaryCards(pdf: PdfReport, data: ReportData) {
  const { active, atRisk, openAi } = summary(data);
  const cards: Array<[string, string]> = [
    ["Avance global", pct(data.globalPercent)],
    ["Disciplinas bajo la meta", `${atRisk} / ${data.disciplines.length}`],
    ["Hallazgos IA abiertos", String(openAi)],
    ["Hito activo", active?.name ?? "Todos completados"],
  ];
  pdf.section("Resumen ejecutivo", 80);
  const width = (WIDTH - 30) / 4;
  cards.forEach(([label, value], i) => {
    const x = MARGIN + i * (width + 10);
    pdf.doc.roundedRect(x, pdf.y, width, 50, 4).lineWidth(0.8).strokeColor(COLOR.line).stroke();
    pdf.write(label, x + 8, pdf.y + 8, width - 16, 8, COLOR.muted);
    pdf.write(value, x + 8, pdf.y + 23, width - 16, value.length > 9 ? 9.5 : 15, COLOR.design, { bold: true });
  });
  pdf.y += 60;
  pdf.paragraph(`D (diseño PDF): ${pct(data.designPercent)}   |   M (modelo BIM): ${pct(data.modelPercent)}   |   Brecha D - M: ${points(data.gapPercent)}`, 10, COLOR.ink);
}

function disciplineBars(pdf: PdfReport, data: ReportData) {
  pdf.section(`Avance por disciplina (${data.disciplines.length})`, 70);
  const barX = MARGIN + 175;
  const barWidth = 190;
  for (const d of data.disciplines) {
    pdf.ensure(34);
    pdf.write(d.name, MARGIN, pdf.y + 2, 165, 9, COLOR.ink, { bold: true });
    pdf.write(`${pct(d.percent)}${d.isCritical ? " · crítica" : ""}`, MARGIN, pdf.y + 14, 165, 8, COLOR.muted);
    ([["D", d.designPercent, COLOR.design], ["M", d.modelPercent, COLOR.model]] as const).forEach(([label, value, color], i) => {
      const y = pdf.y + 2 + i * 12;
      pdf.doc.rect(barX, y, barWidth, 8).fill(COLOR.track);
      if (value) pdf.doc.rect(barX, y, (barWidth * value) / 100, 8).fill(color);
      pdf.write(`${label} ${pct(value)}`, barX + barWidth + 8, y, 65, 8, COLOR.ink);
    });
    const wide = d.gapPercent !== null && Math.abs(d.gapPercent) > 10;
    pdf.write(d.gapPercent === null ? "" : `Brecha ${points(d.gapPercent)}`, MARGIN + WIDTH - 80, pdf.y + 8, 80, 8, wide ? COLOR.warn : COLOR.ok, { align: "right" });
    pdf.y += 32;
  }
}

const chartDate = (iso: string) => displayDate(iso).slice(0, 5);

/** D y M de una disciplina en los últimos cortes. */
function evolutionChart(pdf: PdfReport, code: string, name: string, cuts: Snapshot[], x: number, y: number, width: number) {
  const height = 110;
  const left = x + 24;
  const top = y + 22;
  const plotWidth = width - 38;
  const plotHeight = height - 44;
  pdf.doc.roundedRect(x, y, width, height, 4).lineWidth(0.8).strokeColor(COLOR.line).stroke();
  pdf.write(name.length > 34 ? `${name.slice(0, 33)}…` : name, x + 6, y + 6, width - 12, 8, COLOR.ink, { bold: true });
  for (const mark of [0, 50, 100]) {
    const lineY = top + plotHeight * (1 - mark / 100);
    pdf.doc.moveTo(left, lineY).lineTo(left + plotWidth, lineY).lineWidth(0.4).strokeColor(COLOR.line).stroke();
    pdf.write(String(mark), x + 2, lineY - 3, 18, 6, COLOR.muted, { align: "right" });
  }
  const at = (i: number) => left + (cuts.length === 1 ? plotWidth / 2 : (plotWidth * i) / (cuts.length - 1));
  cuts.forEach((cut, i) => pdf.write(chartDate(cut.cutDate), at(i) - 14, top + plotHeight + 6, 28, 6, COLOR.muted, { align: "center" }));
  for (const [key, color] of [["designPercent", COLOR.design], ["modelPercent", COLOR.model]] as const) {
    let last: [number, number] | null = null;
    cuts.forEach((cut, i) => {
      const value = cut.disciplines.find((d) => d.code === code)?.[key] ?? null;
      const point: [number, number] | null = value === null ? null : [at(i), top + plotHeight * (1 - value / 100)];
      if (last && point) pdf.doc.moveTo(...last).lineTo(...point).lineWidth(1.2).strokeColor(color).stroke();
      if (point) pdf.doc.circle(point[0], point[1], 1.8).fill(color);
      last = point;
    });
  }
}

function historySection(pdf: PdfReport, data: ReportData, history: Snapshot[]) {
  pdf.section("Comparativo y evolución histórica");
  if (history.length === 0) return pdf.paragraph("Todavía no hay cortes guardados.");
  if (history.length === 1) pdf.paragraph("Hay un solo corte guardado. El comparativo sale a partir del segundo.");
  else {
    const c = compareSnapshots(history[0], history[1]);
    const goal = c.goal ? ` Meta: ${c.goal.name}, ${c.goal.minPercent}% al ${displayDate(c.goal.date)}.` : "";
    pdf.paragraph(`Avance del modelo (M) entre el ${displayDate(c.from.cutDate)} y el ${displayDate(c.to.cutDate)} (${c.weeks} semanas).${goal}`);
    const row = (name: string, t: Trend): Cell[] => [
      name, pct(t.previous), pct(t.current), points(t.change), pace(t),
      t.requiredPerWeek === null ? "-" : `${t.requiredPerWeek} pts/sem`,
      { text: paceStatus(t), color: t.status === "CUMPLE" || t.status === "LOGRADA" ? COLOR.ok : t.status ? COLOR.warn : COLOR.muted },
    ];
    pdf.table(
      [
        { title: "Disciplina", width: 134 }, { title: chartDate(c.from.cutDate), width: 52, align: "right" },
        { title: chartDate(c.to.cutDate), width: 52, align: "right" }, { title: "Variación", width: 58, align: "right" },
        { title: "Ritmo", width: 66, align: "right" }, { title: "Requerido", width: 66, align: "right" },
        { title: "Estado", width: WIDTH - 428 },
      ],
      [row("Proyecto", c.global.model), ...c.disciplines.map((d) => row(d.name, d.model))]
    );
  }

  const cuts = history.slice(0, 5).reverse();
  const critical = data.disciplines.filter((d) => d.isCritical);
  const shown = (critical.length ? critical : data.disciplines).slice(0, 8);
  pdf.ensure(150);
  pdf.paragraph(`Evolución en los últimos ${cuts.length} cortes, disciplinas críticas. Azul oscuro: D (diseño). Azul claro: M (modelo).`);
  const width = (WIDTH - 12) / 2;
  shown.forEach((d, i) => {
    if (i % 2 === 0) pdf.ensure(118);
    evolutionChart(pdf, d.code, d.name, cuts, MARGIN + (i % 2) * (width + 12), pdf.y, width);
    if (i % 2 === 1 || i === shown.length - 1) pdf.y += 120;
  });
}

export async function generateExecutivePdfBuffer({ data, sections, history }: ReportInput): Promise<Buffer> {
  const pdf = new PdfReport();
  pdf.doc.rect(0, 0, 595.28, 8).fill(COLOR.design);
  pdf.write("TRIMBLE CONNECT · VALIDADOR BIM", MARGIN, pdf.y, WIDTH, 9, COLOR.design, { bold: true });
  pdf.write("Informe Ejecutivo de Validación BIM", MARGIN, pdf.y + 16, WIDTH, 18, COLOR.ink, { bold: true });
  pdf.y += 42;
  pdf.paragraph(
    [
      `Proyecto: ${data.projectName}`, `Corte: ${displayDate(data.cutDate)}`, `Modelo: ${data.modelName}`,
      ...(data.userEmail ? [`Generado por: ${data.userEmail}`] : []),
    ].join(" · ")
  );

  if (sections.has("RESUMEN")) summaryCards(pdf, data);
  if (sections.has("DISCIPLINAS")) disciplineBars(pdf, data);
  if (sections.has("HALLAZGOS")) {
    pdf.section("Hallazgos IA y calidad");
    if (data.checklist.length === 0) pdf.paragraph("No hay ítems en el checklist.");
    else {
      pdf.table(
        [{ title: "Hallazgo", width: 285 }, { title: "Disciplina", width: 84 }, { title: "Origen", width: 60 }, { title: "Estado", width: WIDTH - 429 }],
        sortedChecklist(data).map((item) => [
          [
            item.title, item.description,
            item.evidencePdfName ? `${item.evidencePdfName}, pág. ${item.evidencePdfPage ?? 1}` : "",
          ].filter(Boolean).join("\n"),
          disciplineName(data, item.discipline), SOURCE_LABEL[item.sourceType],
          { text: `${CHECK_LABEL[item.status]}${item.linkedTodoId ? "\nTo-Do creado" : ""}`, color: item.status === "CUMPLE" ? COLOR.ok : item.status === "OBSERVACION" ? COLOR.warn : COLOR.muted },
        ])
      );
    }
  }
  if (sections.has("CAMBIOS")) {
    pdf.section("Cambios de versión");
    if (data.changes.length === 0) pdf.paragraph("No hay cambios registrados.");
    else {
      pdf.table(
        [{ title: "Elemento", width: 110 }, { title: "Cambio", width: 215 }, { title: "Versiones", width: 94 }, { title: "Estado", width: WIDTH - 419 }],
        data.changes.slice(0, MAX_CHANGES).map((c) => [
          c.elementName,
          `${c.detailSummary}${c.previousValue && c.newValue ? `: ${c.previousValue} → ${c.newValue}` : ""}`,
          `${c.fromVersion} → ${c.toVersion}`,
          c.revalidated ? { text: "Revalidado", color: COLOR.ok } : { text: "Por revalidar", color: COLOR.warn },
        ])
      );
      if (data.changes.length > MAX_CHANGES) {
        pdf.paragraph(`Se muestran ${MAX_CHANGES} de ${data.changes.length} cambios. La lista completa está en el Excel.`);
      }
    }
  }
  if (sections.has("HITOS")) {
    pdf.section("Hitos y candados");
    if (data.milestones.length === 0) pdf.paragraph("No hay hitos definidos.");
    else {
      pdf.table(
        [{ title: "Hito", width: 110 }, { title: "Estado", width: 70 }, { title: "Mínimo", width: 50, align: "right" }, { title: "Fecha", width: 70 }, { title: "Candado", width: WIDTH - 300 }],
        data.milestones.map((m) => [
          m.name, MILESTONE_LABEL[m.status], `${m.gateMinPercent}%`, m.dueDate ? displayDate(m.dueDate) : "-",
          m.isGateLocked ? { text: `Bloqueado. ${m.lockReason ?? ""}`, color: COLOR.warn } : "Abierto",
        ])
      );
    }
  }
  if (sections.has("HISTORICO")) historySection(pdf, data, history);
  return pdf.finish(`Validador BIM · Informe Ejecutivo · ${data.projectName}`);
}

// -------------------------------------------------------------- Excel

export async function generateExecutiveExcelBuffer({ data, sections, history }: ReportInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Validador BIM - Trimble Connect";

  const sheet = (name: string, columns: Array<[string, number]>, rows: unknown[][]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = columns.map(([header, width]) => ({ header, width }));
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E4E8C" } };
    ws.addRows(rows);
    ws.eachRow((row) => { row.alignment = { vertical: "top", wrapText: true }; });
    if (rows.length > 0) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
    return ws;
  };

  if (sections.has("RESUMEN")) {
    const { active, atRisk, openAi } = summary(data);
    sheet("Resumen Ejecutivo", [["Dato", 30], ["Valor", 45]], [
      ["Proyecto", data.projectName],
      ["Fecha de corte", displayDate(data.cutDate)],
      ["Modelo activo", data.modelName],
      ...(data.userEmail ? [["Generado por", data.userEmail]] : []),
      ["Avance global (%)", data.globalPercent],
      ["D - Diseño PDF (%)", data.designPercent],
      ["M - Modelo BIM (%)", data.modelPercent],
      ["Brecha D - M (pts)", data.gapPercent],
      ["Disciplinas bajo la meta", atRisk],
      ["Hallazgos IA abiertos", openAi],
      ["Hito activo", active?.name ?? "Todos completados"],
    ]).autoFilter = undefined;
  }
  if (sections.has("DISCIPLINAS")) {
    sheet(
      "Disciplinas",
      [["Disciplina", 34], ["Crítica", 10], ["Peso", 8], ["Avance (%)", 12], ["D (%)", 10], ["M (%)", 10], ["Brecha D - M (pts)", 19]],
      data.disciplines.map((d) => [d.name, d.isCritical ? "Sí" : "No", d.weight, d.percent, d.designPercent, d.modelPercent, d.gapPercent])
    );
  }
  if (sections.has("HALLAZGOS")) {
    sheet(
      "Checklist & IA",
      [["Disciplina", 26], ["Título", 40], ["Origen", 14], ["Estado", 14], ["Descripción", 60], ["PDF Evidencia", 22], ["Página", 9], ["Elemento 3D", 26], ["To-Do", 20]],
      sortedChecklist(data).map((i) => [
        disciplineName(data, i.discipline), i.title, SOURCE_LABEL[i.sourceType], CHECK_LABEL[i.status], i.description,
        i.evidencePdfName, i.evidencePdfPage, i.linkedElementId, i.linkedTodoId,
      ])
    );
  }
  if (sections.has("CAMBIOS")) {
    sheet(
      "Cambios de versión",
      [["Modelo", 26], ["De", 10], ["A", 10], ["Elemento", 28], ["ID", 26], ["Categoría", 22], ["Tipo", 14], ["Detalle", 45], ["Valor anterior", 20], ["Valor nuevo", 20], ["Revalidado", 12]],
      data.changes.map((c) => [
        c.modelName, c.fromVersion, c.toVersion, c.elementName, c.elementId, c.category, c.changeType, c.detailSummary,
        c.previousValue, c.newValue, c.revalidated ? "Sí" : "No",
      ])
    );
  }
  if (sections.has("HITOS")) {
    sheet(
      "Hitos y Candados",
      [["Hito", 26], ["Estado", 14], ["Mínimo (%)", 12], ["Fecha límite", 14], ["Candado", 70]],
      data.milestones.map((m) => [
        m.name, MILESTONE_LABEL[m.status], m.gateMinPercent, m.dueDate ? displayDate(m.dueDate) : "",
        m.isGateLocked ? `Bloqueado. ${m.lockReason ?? ""}` : "Abierto",
      ])
    );
  }
  if (sections.has("HISTORICO")) {
    sheet(
      "Histórico de cortes",
      [["Fecha", 12], ["Informe", 28], ["Disciplina", 34], ["Avance (%)", 12], ["D (%)", 10], ["M (%)", 10], ["Brecha D - M (pts)", 19]],
      history.flatMap((s) => [
        [displayDate(s.cutDate), s.label, "Proyecto", s.globalPercent, s.designPercent, s.modelPercent, s.gapPercent],
        ...s.disciplines.map((d) => [displayDate(s.cutDate), s.label, d.name, d.percent, d.designPercent, d.modelPercent, d.gapPercent]),
      ])
    );
    if (history.length > 1) {
      const c = compareSnapshots(history[0], history[1]);
      const [from, to] = [displayDate(c.from.cutDate), displayDate(c.to.cutDate)];
      const rows = [{ name: "Proyecto", ...c.global }, ...c.disciplines].flatMap((d) =>
        ([["Avance", d.percent], ["D", d.design], ["M", d.model]] as const).map(([measure, t]) => [
          d.name, measure, t.previous, t.current, t.change, t.pacePerWeek, t.requiredPerWeek, paceStatus(t),
        ])
      );
      sheet(
        "Comparativo",
        [["Disciplina", 34], ["Medida", 10], [`${from} (%)`, 16], [`${to} (%)`, 16], ["Variación (pts)", 15], ["Ritmo (pts/sem)", 16], ["Requerido (pts/sem)", 19], ["Estado", 18]],
        rows
      );
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
