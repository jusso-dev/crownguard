/** Renders PDFs off the main thread. Takes the user's data and builds the document the same way the main thread does. */
import { renderPdfBlob, type PdfJob } from "./browserPdf";

export interface PdfWorkerRequest {
  id: number;
  job: PdfJob;
  generatedAt: string;
}

export type PdfWorkerResponse = { id: number; ok: true; blob: Blob } | { id: number; ok: false; error: string };

self.onmessage = async (event: MessageEvent<PdfWorkerRequest>) => {
  const { id, job, generatedAt } = event.data;
  let response: PdfWorkerResponse;
  try {
    response = { id, ok: true, blob: await renderPdfBlob(job, new Date(generatedAt)) };
  } catch (e) {
    response = { id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(response);
};
