import { createElement, type ReactElement } from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import type { Catalogue } from "../content/schema";
import type { Assessment } from "../format/schema";
import { AiRegisterDocument, ReportDocument, SocDocument } from "./Document";
import { buildAiRegisterReport, buildReport, buildSocReport } from "./model";

/** The full crown-jewel report, the standalone AI use-case register, or the standalone SOC maturity report. */
export type PdfKind = "report" | "ai-register" | "soc";

/** The PDF document for an assessment. Every renderer (worker, main thread, CLI, tests) starts here. */
export function documentFor(catalogue: Catalogue, kind: PdfKind, assessment: Assessment, generatedAt = new Date()): ReactElement<DocumentProps> {
  const element =
    kind === "ai-register"
      ? createElement(AiRegisterDocument, { model: buildAiRegisterReport(catalogue, assessment, generatedAt) })
      : kind === "soc"
        ? createElement(SocDocument, { model: buildSocReport(catalogue, assessment, generatedAt) })
        : createElement(ReportDocument, { model: buildReport(catalogue, assessment, generatedAt) });
  return element as unknown as ReactElement<DocumentProps>;
}
