/** Node only: render a PDF to a file with the fonts shipped beside this module. */
import { renderToBuffer, renderToFile } from "@react-pdf/renderer";
import type { ReactElement } from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { registerFontsFromDisk } from "./fonts";

export async function renderPdfToFile(document: ReactElement<DocumentProps>, outPath: string): Promise<void> {
  registerFontsFromDisk();
  await renderToFile(document, outPath);
}

/** The same, in memory, for a caller that writes the file itself. */
export async function renderPdfToBytes(document: ReactElement<DocumentProps>): Promise<Uint8Array> {
  registerFontsFromDisk();
  return renderToBuffer(document);
}
