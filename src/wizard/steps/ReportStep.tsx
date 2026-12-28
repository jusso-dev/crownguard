import { useState } from "react";
import { catalogue, ensurePlatforms, ensureReportContent } from "../../content/catalogue";
import { SOURCES_LAST_CHECKED } from "../../content/sourcesChecked";
import { useEnsurePlatforms, useEnsureReportContent } from "../../content/useCatalogue";
import { buildReport } from "../../report/model";
import { formatAbn, isValidAbn } from "../../engine/abn";
import { aboutRows, registerTable, toCsv } from "../../engine/aiExport";
import { socMaturity } from "../../engine/soc";
import { socProviders } from "../../format/vocab";
import { platform } from "../../platform";
import { fileNames, requestOpenFile, requestSocGroup } from "../files";
import { useStore } from "../store";
import { modeOf, stepIndex } from "../flow";
import { IsmBaselinePicker, useIsmSummary } from "../IsmBaseline";
import { EssentialsPicker } from "../EssentialsOption";
import { Button, Card, StepHeader } from "../ui";
import { HERE } from "../where";

export function ReportStep() {
  const assessment = useStore((s) => s.assessment);
  const setMode = useStore((s) => s.setMode);
  const ism = useIsmSummary();
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">("idle");
  const [docxStatus, setDocxStatus] = useState<"idle" | "working" | "done" | "error">("idle");
  const [socExportStatus, setSocExportStatus] = useState<"idle" | "working" | "done" | "error">("idle");
  const [socExportKind, setSocExportKind] = useState<"csv" | "xlsx">("xlsx");
  const [aiExportStatus, setAiExportStatus] = useState<"idle" | "working" | "done" | "error">("idle");
  const [aiExportKind, setAiExportKind] = useState<"csv" | "xlsx">("xlsx");
  const [exportStatus, setExportStatus] = useState<"idle" | "working" | "done" | "error">("idle");
  const [exportKind, setExportKind] = useState<"csv" | "xlsx">("xlsx");
  const [saved, setSaved] = useState<"downloaded" | "saved">("downloaded");
  const [docxSaved, setDocxSaved] = useState<"downloaded" | "saved">("downloaded");
  const [socExportSaved, setSocExportSaved] = useState<"downloaded" | "saved">("downloaded");
  const [aiExportSaved, setAiExportSaved] = useState<"downloaded" | "saved">("downloaded");
  const [exportSaved, setExportSaved] = useState<"downloaded" | "saved">("downloaded");
  const [pageStatus, setPageStatus] = useState<"idle" | "working" | "downloaded" | "saved" | "error">("idle");
  const [error, setError] = useState<string>();
  const [pageError, setPageError] = useState<string>();
  const [docxError, setDocxError] = useState<string>();
  const [socExportError, setSocExportError] = useState<string>();
  const [aiExportError, setAiExportError] = useState<string>();
  const [exportError, setExportError] = useState<string>();
  const mode = modeOf(assessment);
  const standalone = mode !== "full";
  const platformsReady = useEnsurePlatforms(assessment.platforms);
  const reportReady = useEnsureReportContent();
  const model = standalone || !platformsReady || !reportReady ? undefined : buildReport(catalogue, assessment);
  const socWorkbook = assessment.soc?.workbook;
  const socResult = mode === "soc" && catalogue.soc ? socMaturity(catalogue.soc.model, catalogue.soc.questions, assessment.soc ?? { answers: {}, outOfScope: [] }) : undefined;

  async function generateDocx() {
    setDocxStatus("working");
    setDocxError(undefined);
    try {
      const { buildSocDocx } = await import("../../report/socDocx");
      const now = new Date();
      const bytes = buildSocDocx(catalogue, assessment, now);
      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
      const result = await platform.saveAs(
        fileNames.socDocx(assessment.org.name),
        blob,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      if (result === "cancelled" || result === "failed") {
        setDocxStatus("idle");
        return;
      }
      setDocxSaved(result);
      setDocxStatus("done");
    } catch (e) {
      console.error(e);
      setDocxError((e as Error).message);
      setDocxStatus("error");
    }
  }

  async function exportSocScores(ext: "csv" | "xlsx") {
    setSocExportKind(ext);
    setSocExportStatus("working");
    setSocExportError(undefined);
    try {
      const { buildSocXlsx, socAspectsCsv } = await import("../../report/socWorkbook");
      const now = new Date();
      const data = ext === "csv" ? socAspectsCsv(catalogue, assessment) : buildSocXlsx(catalogue, assessment, now);
      const mime = ext === "csv" ? "text/csv;charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      const result = await platform.saveAs(fileNames.socScores(assessment.org.name, ext, now), data, mime);
      if (result === "cancelled" || result === "failed") {
        setSocExportStatus("idle");
        return;
      }
      setSocExportSaved(result);
      setSocExportStatus("done");
    } catch (e) {
      console.error(e);
      setSocExportError((e as Error).message);
      setSocExportStatus("error");
    }
  }

  async function exportRiskRegister(ext: "csv" | "xlsx") {
    setExportKind(ext);
    setExportStatus("working");
    setExportError(undefined);
    try {
      await Promise.all([ensurePlatforms(assessment.platforms), ensureReportContent()]);
      const { buildRiskRegisterXlsx, riskRegisterCsv } = await import("../../report/riskWorkbook");
      const now = new Date();
      const data = ext === "csv" ? riskRegisterCsv(catalogue, assessment) : buildRiskRegisterXlsx(catalogue, assessment, now);
      const mime = ext === "csv" ? "text/csv;charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      const result = await platform.saveAs(fileNames.riskRegister(assessment.org.name, ext, now), data, mime);
      if (result === "cancelled" || result === "failed") {
        setExportStatus("idle");
        return;
      }
      setExportSaved(result);
      setExportStatus("done");
    } catch (e) {
      console.error(e);
      setExportError((e as Error).message);
      setExportStatus("error");
    }
  }

  async function downloadPage() {
    setPageStatus("working");
    setPageError(undefined);
    try {
      await Promise.all([ensurePlatforms(assessment.platforms), ensureReportContent()]);
      const { buildAiRegisterHtml, buildReportHtml } = await import("../../report/html");
      const now = new Date();
      const [name, page] = mode === "ai-register" ? [mode, buildAiRegisterHtml(catalogue, assessment, now)] as const : ["full", buildReportHtml(catalogue, assessment, now)] as const;
      const result = await platform.saveAs(fileNames.accessibleReport(assessment.org.name, name, now), page, "text/html;charset=utf-8");
      setPageStatus(result === "cancelled" || result === "failed" ? "idle" : result);
    } catch (e) {
      console.error(e);
      setPageError((e as Error).message);
      setPageStatus("error");
    }
  }

  async function exportAiRegister(ext: "csv" | "xlsx") {
    setAiExportKind(ext);
    setAiExportStatus("working");
    setAiExportError(undefined);
    try {
      const now = new Date();
      const t = registerTable(catalogue, assessment, { asAt: now });
      const data =
        ext === "csv"
          ? toCsv(t)
          : (await import("../../lib/xlsx")).buildXlsx(
              [
                { name: "Register", rows: [t.headers, ...t.rows], header: true, widths: t.headers.map((h) => (/Description|gaps|missing/i.test(h) ? 48 : 22)) },
                { name: "About", rows: aboutRows(catalogue, assessment, { asAt: now }), widths: [18, 110] },
              ],
              now,
            );
      const mime = ext === "csv" ? "text/csv;charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      const result = await platform.saveAs(fileNames.register(assessment.org.name, ext, now), data, mime);
      if (result === "cancelled" || result === "failed") {
        setAiExportStatus("idle");
        return;
      }
      setAiExportSaved(result);
      setAiExportStatus("done");
    } catch (e) {
      console.error(e);
      setAiExportError((e as Error).message);
      setAiExportStatus("error");
    }
  }

  async function generate() {
    setStatus("working");
    setError(undefined);
    try {
      await Promise.all([ensurePlatforms(assessment.platforms), ensureReportContent()]);
      const { renderPdf } = await import("../../report/pdfClient");
      const now = new Date();
      const kind = mode === "full" ? "report" : mode;
      const blob = await renderPdf(kind, assessment, now);
      const result = await platform.saveAs(fileNames.report(assessment.org.name, mode, now), blob, "application/pdf");
      // On desktop the save dialog can be cancelled, or the write can fail (the user has already been told why).
      if (result === "cancelled" || result === "failed") {
        setStatus("idle");
        return;
      }
      setSaved(result);
      setStatus("done");
    } catch (e) {
      console.error(e);
      setError((e as Error).message);
      setStatus("error");
    }
  }

  return (
    <>
      {mode === "ai-register" ? (
        <StepHeader title="Download your register">
          The PDF is built in your browser. It holds your register in the DTA&apos;s Standard for accountability&apos;s
          minimum fields, readiness for each use case, the key dates and the sources. The same register is
          available as an accessible web page, or as CSV or XLSX (also on the AI register step) for spreadsheets.
        </StepHeader>
      ) : mode === "soc" ? (
        <StepHeader title="Download your executive SOC report">
          Build a branded executive PDF and an editable Word (.docx) report directly in your browser, including the
          executive summary, domain radar, aspect profile, improvement priorities, capability gaps
          {socWorkbook?.nistCsf ? `, ${socWorkbook.nistCsf.version} alignment` : ""} and assessor notes. You can also
          download the aspect profile as CSV, or the full SOC workbook as XLSX, for spreadsheets and assistive
          technology.
        </StepHeader>
      ) : (
        <StepHeader title="Download your report">
          The PDF is built in your browser. It includes an executive summary, your crown-jewel register, a risk register,
          findings with recommended fixes, a 30/60/90-day roadmap, framework alignment and references. The same
          report is available as an accessible web page. For spreadsheets, download the risk register as CSV, or the
          risk register and roadmap workbook as XLSX.
        </StepHeader>
      )}
      <Card className="max-w-xl overflow-hidden p-0!">
        <div className="p-6">
        {mode === "ai-register" ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-2.5 text-sm [&_dd]:text-ink [&_dd]:tabular-nums">
            <dt className="text-muted">Organisation</dt><dd>{assessment.org.name}</dd>
            {assessment.org.abn && (
              <>
                <dt className="text-muted">ABN</dt>
                <dd className="font-mono">{isValidAbn(assessment.org.abn) ? formatAbn(assessment.org.abn) : "Invalid, not printed"}</dd>
              </>
            )}
            <dt className="text-muted">Logo</dt><dd>{assessment.branding.logoDataUrl ? "Added" : "None (add one on the Organisation or Branding step)"}</dd>
            <dt className="text-muted">AI use cases</dt>
            <dd>
              {assessment.aiRegister?.entries.length ?? 0} recorded
              {assessment.aiRegister?.entries.some((e) => e.example) ? `, ${assessment.aiRegister.entries.filter((e) => e.example).length} example` : ""}
            </dd>
            <dt className="text-muted">Marking</dt><dd>{assessment.branding.marking}</dd>
            {SOURCES_LAST_CHECKED !== "unknown" && (
              <>
                <dt className="text-muted">Sources last checked</dt>
                <dd>{SOURCES_LAST_CHECKED}</dd>
              </>
            )}
          </dl>
        ) : mode === "soc" ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-2.5 text-sm [&_dd]:text-ink [&_dd]:tabular-nums">
            <dt className="text-muted">Organisation</dt><dd>{assessment.org.name}</dd>
            {assessment.org.abn && (
              <>
                <dt className="text-muted">ABN</dt>
                <dd className="font-mono">{isValidAbn(assessment.org.abn) ? formatAbn(assessment.org.abn) : "Invalid, not printed"}</dd>
              </>
            )}
            <dt className="text-muted">Logo</dt><dd>{assessment.branding.logoDataUrl ? "Added" : "None (add one on the Organisation or Branding step)"}</dd>
            {socWorkbook && (
              <>
                <dt className="text-muted">Source workbook</dt>
                <dd>{socWorkbook.fileName}{socWorkbook.version ? ` (SOC-CMM v${socWorkbook.version})` : ""}</dd>
              </>
            )}
            {assessment.soc?.provider && (
              <>
                <dt className="text-muted">Operating model</dt>
                <dd>{socProviders[assessment.soc.provider]}</dd>
              </>
            )}
            {!socWorkbook && (
              <>
                <dt className="text-muted">Questions answered</dt>
                <dd>{socResult ? `${socResult.answered} of ${socResult.total}` : "…"}</dd>
              </>
            )}
            <dt className="text-muted">{socWorkbook ? "Overall maturity" : "Indicative overall"}</dt>
            <dd>{socResult ? (socResult.overall === null ? "Not assessed" : `${socResult.overall.toFixed(socWorkbook ? 2 : 1)} / 5`) : "…"}</dd>
            {socWorkbook?.nistCsf && (
              <>
                <dt className="text-muted">Framework mapping</dt>
                <dd>{socWorkbook.nistCsf.version} ({socWorkbook.nistCsf.functions.length} functions)</dd>
              </>
            )}
            <dt className="text-muted">Marking</dt><dd>{assessment.branding.marking}</dd>
            {SOURCES_LAST_CHECKED !== "unknown" && (
              <>
                <dt className="text-muted">Sources last checked</dt>
                <dd>{SOURCES_LAST_CHECKED}</dd>
              </>
            )}
          </dl>
        ) : (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-2.5 text-sm [&_dd]:text-ink [&_dd]:tabular-nums">
            <dt className="text-muted">Organisation</dt><dd>{assessment.org.name}</dd>
            {assessment.org.abn && (
              <>
                <dt className="text-muted">ABN</dt>
                <dd className="font-mono">{isValidAbn(assessment.org.abn) ? formatAbn(assessment.org.abn) : "Invalid, not printed"}</dd>
              </>
            )}
            <dt className="text-muted">Logo</dt><dd>{assessment.branding.logoDataUrl ? "Added" : "None (add one on the Organisation or Branding step)"}</dd>
            <dt className="text-muted">Platforms</dt><dd>{model ? model.platformNames.join(", ") : "Loading…"}</dd>
            <dt className="text-muted">Licence</dt>
            <dd>{model ? model.licenceNames.map((name) => <span key={name} className="block">{name}</span>) : "…"}</dd>
            <dt className="text-muted">Crown jewels</dt><dd>{model ? model.risks.length : "…"}</dd>
            <dt className="text-muted">Questions answered</dt>
            <dd>
              {model
                ? `${model.questions.filter((q) => model.answers[q.id]).length} of ${model.questions.length}`
                : "…"}
            </dd>
            <dt className="text-muted">Roadmap actions</dt><dd>{model ? model.roadmap.length : "…"}</dd>
            <dt className="text-muted">ISM baseline</dt>
            <dd>
              {ism ? `${ism.label}: ${ism.findings.length} of ${ism.totalFindings} findings annotated` : "Not shown"}
            </dd>
            <dt className="text-muted">ASD Essentials</dt>
            <dd>{model?.essentials ? `${model.essentials.framework.name}, indicative` : "Not shown"}</dd>
            {model?.soc && (
              <>
                <dt className="text-muted">SOC maturity</dt>
                <dd>
                  {model.soc.result.overall === null
                    ? "Not assessed"
                    : `${model.soc.result.overall.toFixed(model.soc.workbook ? 2 : 1)} / 5 (${model.soc.workbook ? "imported workbook" : "indicative"})`}
                </dd>
              </>
            )}
            {model?.aiRegister && (
              <>
                <dt className="text-muted">AI use cases</dt>
                <dd>
                  {model.aiRegister.entries.length}, {model.aiRegister.openGaps} readiness gap{model.aiRegister.openGaps === 1 ? "" : "s"} open
                  {model.aiRegister.examples ? ` (${model.aiRegister.examples} example)` : ""}
                </dd>
              </>
            )}
            <dt className="text-muted">Marking</dt><dd>{assessment.branding.marking}</dd>
            {SOURCES_LAST_CHECKED !== "unknown" && (
              <>
                <dt className="text-muted">Sources last checked</dt>
                <dd>{SOURCES_LAST_CHECKED}</dd>
              </>
            )}
          </dl>
        )}
        </div>
        <div className="border-t border-rule bg-paper p-6">
        {!standalone && (
          <div className="mb-5">
            <IsmBaselinePicker />
            <div className="mt-4">
              <EssentialsPicker />
            </div>
          </div>
        )}
        <div className="space-y-2.5">
          <Button
            className="w-full py-2.5"
            loading={status === "working"}
            disabled={!standalone && !model}
            onClick={() => void generate()}
          >
            {status === "working" ? "Building PDF…" : "Generate PDF report"}
          </Button>
          {mode !== "soc" && (
            <>
              <Button variant="secondary" className="w-full whitespace-normal!" loading={pageStatus === "working"} disabled={mode === "full" ? !model : !assessment.aiRegister?.entries.length} onClick={() => void downloadPage()}>
                {pageStatus === "working" ? "Building web page…" : "Download accessible report (web page)"}
              </Button>
              <p className="text-xs text-muted">{mode === "full" ? "The full report" : "The register, with each open gap and its fix,"} as one web page, for screen readers, larger text and small screens. It opens in any browser, offline.</p>
            </>
          )}
          {!standalone && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={exportStatus === "working" && exportKind === "csv"}
                  disabled={!model || model.risks.length === 0 || exportStatus === "working"}
                  onClick={() => void exportRiskRegister("csv")}
                >
                  Download risk register (CSV)
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={exportStatus === "working" && exportKind === "xlsx"}
                  disabled={!model || model.risks.length === 0 || exportStatus === "working"}
                  onClick={() => void exportRiskRegister("xlsx")}
                >
                  Download workbook (XLSX)
                </Button>
              </div>
              {model && model.risks.length === 0 && (
                <p className="text-xs text-muted">
                  Add at least one crown jewel on your selected platform{assessment.platforms.length === 1 ? "" : "s"} to export the risk register.
                </p>
              )}
            </>
          )}
          {(mode === "soc" || Boolean(assessment.soc)) && (
            <>
              <Button
                variant="secondary"
                className="w-full py-2.5"
                loading={docxStatus === "working"}
                disabled={!catalogue.soc || !assessment.soc || docxStatus === "working"}
                onClick={() => void generateDocx()}
              >
                {docxStatus === "working" ? "Building Word report…" : "Download SOC maturity report (Word)"}
              </Button>
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={socExportStatus === "working" && socExportKind === "csv"}
                  disabled={!catalogue.soc || !assessment.soc || socExportStatus === "working"}
                  onClick={() => void exportSocScores("csv")}
                >
                  Download SOC scores (CSV)
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={socExportStatus === "working" && socExportKind === "xlsx"}
                  disabled={!catalogue.soc || !assessment.soc || socExportStatus === "working"}
                  onClick={() => void exportSocScores("xlsx")}
                >
                  Download SOC workbook (XLSX)
                </Button>
              </div>
              {mode === "soc" && !assessment.soc && (
                <p className="text-xs text-muted">
                  Answer at least one SOC maturity question or import a SOC-CMM workbook to export Word, CSV or XLSX reports.
                </p>
              )}
            </>
          )}
          {(mode === "ai-register" || Boolean(assessment.aiRegister?.entries.length)) && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={aiExportStatus === "working" && aiExportKind === "csv"}
                  disabled={!assessment.aiRegister?.entries.length || aiExportStatus === "working"}
                  onClick={() => void exportAiRegister("csv")}
                >
                  Download AI register (CSV)
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={aiExportStatus === "working" && aiExportKind === "xlsx"}
                  disabled={!assessment.aiRegister?.entries.length || aiExportStatus === "working"}
                  onClick={() => void exportAiRegister("xlsx")}
                >
                  Download AI register (XLSX)
                </Button>
              </div>
              {mode === "ai-register" && !assessment.aiRegister?.entries.length && (
                <p className="text-xs text-muted">Add at least one AI use case to export the register as CSV or XLSX.</p>
              )}
            </>
          )}
        </div>
        {status === "done" && (
          <p className="mt-3 text-sm text-ok" role="status">
            {saved === "saved" ? "Report saved." : "Report downloaded. Check your downloads folder."}
          </p>
        )}
        {(pageStatus === "downloaded" || pageStatus === "saved") && (
          <p className="mt-2 text-sm text-ok" role="status">
            {pageStatus === "saved" ? "Accessible report saved." : "Accessible report downloaded. Check your downloads folder."}
          </p>
        )}
        {exportStatus === "done" && (
          <p className="mt-2 text-sm text-ok" role="status">
            {exportSaved === "saved"
              ? `Risk register ${exportKind.toUpperCase()} saved.`
              : `Risk register ${exportKind.toUpperCase()} downloaded. Check your downloads folder.`}
          </p>
        )}
        {docxStatus === "done" && (
          <p className="mt-2 text-sm text-ok" role="status">
            {docxSaved === "saved" ? "SOC maturity report saved." : "SOC maturity report downloaded. Check your downloads folder."}
          </p>
        )}
        {socExportStatus === "done" && (
          <p className="mt-2 text-sm text-ok" role="status">
            {socExportSaved === "saved"
              ? `SOC maturity ${socExportKind.toUpperCase()} saved.`
              : `SOC maturity ${socExportKind.toUpperCase()} downloaded. Check your downloads folder.`}
          </p>
        )}
        {aiExportStatus === "done" && (
          <p className="mt-2 text-sm text-ok" role="status">
            {aiExportSaved === "saved"
              ? `AI register ${aiExportKind.toUpperCase()} saved.`
              : `AI register ${aiExportKind.toUpperCase()} downloaded. Check your downloads folder.`}
          </p>
        )}
        <p className="mt-3 text-xs text-muted">Each report is stamped with the date and time it was generated, and the time the answers were last changed.</p>
        {status === "error" && <p className="mt-3 text-sm text-danger" role="alert">Couldn't build the PDF: {error}</p>}
        {pageStatus === "error" && <p className="mt-2 text-sm text-danger" role="alert">Couldn't build the accessible report: {pageError}</p>}
        {exportStatus === "error" && <p className="mt-2 text-sm text-danger" role="alert">Couldn't build the {exportKind.toUpperCase()}: {exportError}</p>}
        {docxStatus === "error" && <p className="mt-2 text-sm text-danger" role="alert">Couldn't build the Word report: {docxError}</p>}
        {socExportStatus === "error" && <p className="mt-2 text-sm text-danger" role="alert">Couldn't build the SOC {socExportKind.toUpperCase()}: {socExportError}</p>}
        {aiExportStatus === "error" && <p className="mt-2 text-sm text-danger" role="alert">Couldn't build the AI register {aiExportKind.toUpperCase()}: {aiExportError}</p>}
        {assessment.soc && (
          <div className="mt-5 border-t border-rule pt-4">
            <p className="max-w-[68ch] text-xs leading-relaxed text-muted">
              Assessed more than one SOC, or this one before? Put them in one executive report that compares the results and gives each its context.
            </p>
            <Button
              variant="secondary"
              className="mt-3"
              onClick={async () => {
                const [{ socEntryOf }, { useSocGroup }] = await Promise.all([import("../../imports/socEntry"), import("../socGroupStore")]);
                const entry = socEntryOf(assessment, "This assessment");
                const { add, setProblem } = useSocGroup.getState();
                const problem = entry ? add(entry, assessment) : "it has no SOC maturity answers";
                // Coming back to a report this assessment is already in isn't a problem.
                setProblem(problem && !problem.includes("already in") ? `Couldn't add this assessment: ${problem}.` : undefined);
                requestSocGroup();
              }}
            >
              Combine with other SOC-CMM assessments
            </Button>
          </div>
        )}
        {standalone && (
          <div className="mt-5 border-t border-rule pt-4">
            <p className="max-w-[68ch] text-xs leading-relaxed text-muted">
              {mode === "soc"
                ? "The full crown-jewel assessment adds your platforms, crown jewels, control posture and risk report alongside your SOC maturity results. Everything you answered comes with you."
                : "The full crown-jewel assessment names the crown jewels these use cases can reach, checks the controls that protect them and rates the risk. Everything in this register comes with you."}
            </p>
            <Button
              variant="secondary"
              className="mt-3"
              onClick={() => setMode("full", stepIndex("full", "environment"))}
            >
              Turn this into a full crown-jewel assessment
            </Button>
          </div>
        )}
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Your progress is saved {HERE}. Use <strong className="font-medium text-ink-2">Save file</strong> at the top to keep a copy, then <strong className="font-medium text-ink-2">Open file</strong> later to update the assessment and regenerate the report. Updating an older report?{" "}
          <button type="button" className="font-medium text-accent underline decoration-accent/30 underline-offset-2" onClick={() => requestOpenFile()}>
            Open its saved file
          </button>
          , add the logo or ABN on the Organisation step, then generate again.
        </p>
        </div>
      </Card>
    </>
  );
}
