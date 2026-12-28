import { pdf } from "@react-pdf/renderer";
import { catalogue, ensurePlatforms, ensureReportContent } from "../content/catalogue";
import type { Assessment } from "../format/schema";
import type { SocGroupInput } from "../format/socGroup";
import { registerFonts } from "./fonts";
import { documentFor, socGroupDocument, type PdfKind } from "./render";
import regular from "./fonts/Inter_400Regular.ttf?url";
import italic from "./fonts/Inter_400Regular_Italic.ttf?url";
import semibold from "./fonts/Inter_600SemiBold.ttf?url";
import bold from "./fonts/Inter_700Bold.ttf?url";

registerFonts({ regular, italic, semibold, bold });

/** One assessment's report, or several SOC assessments in one. */
export type PdfJob = { kind: PdfKind; assessment: Assessment } | { kind: "soc-group"; input: SocGroupInput };

/** Render a PDF in the browser, in the worker or on the main thread, with the content it needs loaded first. */
export async function renderPdfBlob(job: PdfJob, generatedAt: Date): Promise<Blob> {
  await Promise.all([ensurePlatforms(job.kind === "soc-group" ? [] : job.assessment.platforms), ensureReportContent()]);
  return pdf(job.kind === "soc-group" ? socGroupDocument(catalogue, job.input, generatedAt) : documentFor(catalogue, job.kind, job.assessment, generatedAt)).toBlob();
}
