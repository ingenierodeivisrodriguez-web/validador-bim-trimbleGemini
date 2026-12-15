import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env";
import { ChecklistItem } from "../types/validator";

export interface BimElementSummary {
  elementId: string;
  category: string;
  name: string;
  level?: string;
}

export interface DesignerPdfInput {
  fileName: string;
  base64Pdf: string;
}

/**
 * Cruza elementos detectados en el modelo BIM 3D contra planos PDF y memorias
 * de la carpeta del diseñador usando Google Gemini multimodal.
 */
export async function runAiDocumentCrossCheck(params: {
  discipline: "ARQUITECTURA" | "ESTRUCTURA" | "MEP";
  bimElements: BimElementSummary[];
  pdfFiles: DesignerPdfInput[];
}): Promise<ChecklistItem[]> {
  if (env.demoMode) {
    return [
      {
        id: "ia-stair-check",
        discipline: params.discipline,
        title: "IA: Escalera 3D vs. Plano de Detalle",
        description:
          "El modelo 3D contiene escaleras en Núcleo Central, pero no se encontró lámina con detalle constructivo de escaleras en la carpeta PDF.",
        sourceType: "IA_CRUCE",
        status: "OBSERVACION",
        weight: 2,
        linkedElementId: "#401105",
      },
      {
        id: "ia-col-rebar-check",
        discipline: params.discipline,
        title: "IA: Columnas 3D vs. Despiece de Acero",
        description:
          "Falta despiece de acero para columnas C-12 y C-14 en el plano estructural E-04.pdf (pág. 2).",
        sourceType: "IA_CRUCE",
        status: "OBSERVACION",
        weight: 2,
        evidencePdfName: "E-04.pdf",
        evidencePdfPage: 2,
        linkedElementId: "#401292",
      },
    ];
  }

  if (!env.geminiApiKey) {
    throw new Error("Falta GEMINI_API_KEY en el servidor para ejecutar el análisis con IA.");
  }

  if (params.pdfFiles.length === 0) {
    throw new Error("No se encontraron archivos PDF en la carpeta del diseñador para analizar.");
  }

  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });

  const prompt = `
Eres un auditor técnico BIM. Te entrego:
1) Lista de elementos reales existentes en el modelo 3D de la disciplina ${params.discipline}:
${JSON.stringify(params.bimElements, null, 2)}

2) Los planos PDF y memorias de la carpeta del diseñador adjuntos.

Tu tarea:
- Verifica si cada tipo de elemento del modelo 3D tiene su soporte documental completo en los PDFs (ej. si hay escaleras en el 3D, debe existir detalle de escaleras en los planos; si hay columnas, deben existir despieces de acero y coincidir en nomenclatura).
- Responde EXCLUSIVAMENTE en formato JSON válido con un arreglo de objetos con esta estructura:
[
  {
    "title": "IA: [Elemento 3D] vs. [Documento]",
    "description": "Explicación clara de qué cumple o qué falta",
    "status": "CUMPLE" | "OBSERVACION",
    "evidencePdfName": "nombre_archivo.pdf o null",
    "evidencePdfPage": 1,
    "linkedElementId": "elementId o null"
  }
]
`;

  const contents: Array<Record<string, unknown>> = [{ text: prompt }];
  for (const pdf of params.pdfFiles) {
    contents.push({
      inlineData: {
        mimeType: "application/pdf",
        data: pdf.base64Pdf,
      },
    });
  }

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents,
  });

  const rawText = response.text?.trim() || "";
  const cleanedJson = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();

  let parsed: Array<{
    title: string;
    description: string;
    status: "CUMPLE" | "OBSERVACION";
    evidencePdfName?: string | null;
    evidencePdfPage?: number | null;
    linkedElementId?: string | null;
  }>;

  try {
    parsed = JSON.parse(cleanedJson);
  } catch {
    throw new Error(
      `Gemini devolvió una respuesta que no pudo interpretarse como JSON válido: ${rawText.slice(0, 200)}`
    );
  }

  return parsed.map((item, idx) => ({
    id: `ia-${Date.now()}-${idx}`,
    discipline: params.discipline,
    title: item.title,
    description: item.description,
    sourceType: "IA_CRUCE",
    status: item.status,
    weight: 2,
    evidencePdfName: item.evidencePdfName || undefined,
    evidencePdfPage: item.evidencePdfPage || undefined,
    linkedElementId: item.linkedElementId || undefined,
  }));
}
