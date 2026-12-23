import { ChecklistItem } from "../types/validator";

export const demoCrossCheckFiles = (discipline: string) => ({
  models: [
    { id: `demo-${discipline}-rvt`, name: `${discipline}.rvt` },
    { id: `demo-${discipline}-ifc`, name: `${discipline}.ifc` },
  ],
  pdfs: [
    { id: `demo-${discipline}-e04`, name: "E-04.pdf" },
    { id: `demo-${discipline}-e05`, name: "E-05.pdf" },
  ],
});

export const demoFindings = (discipline: string): ChecklistItem[] => [
  {
    id: "ia-1", discipline, title: "IA: Escalera 3D vs. Plano de Detalle",
    description:
      "El modelo 3D contiene escaleras en Núcleo Central, pero no se encontró lámina con detalle constructivo de escaleras en la carpeta PDF.",
    sourceType: "IA_CRUCE", validationScope: "DISENO_PDF", status: "OBSERVACION", weight: 2, linkedElementId: "#401105",
  },
  {
    id: "ia-2", discipline, title: "IA: Columnas 3D vs. Despiece de Acero",
    description: "Falta despiece de acero para columnas C-12 y C-14 en el plano estructural E-04.pdf (pág. 2).",
    sourceType: "IA_CRUCE", validationScope: "DISENO_PDF", status: "OBSERVACION", weight: 2,
    evidencePdfName: "E-04.pdf", evidencePdfPage: 2, linkedElementId: "#401292",
  },
];
