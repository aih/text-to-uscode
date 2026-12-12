/**
 * Print and PDF for the editor. Print copies the As printed view into a hidden
 * frame with the page's stylesheets and a print stylesheet, and prints the
 * frame, so the host page's own print styles are not involved. PDF lays the
 * USLM out with pdf-lib in the Tinos faces, embedded.
 */

import regularUrl from "@fontsource/tinos/files/tinos-latin-400-normal.woff?url";
import boldUrl from "@fontsource/tinos/files/tinos-latin-700-normal.woff?url";
import italicUrl from "@fontsource/tinos/files/tinos-latin-400-italic.woff?url";
import boldItalicUrl from "@fontsource/tinos/files/tinos-latin-700-italic.woff?url";
import type { PdfFonts } from "../core/pdf.js";

/** A CSS string literal. */
const cssString = (s: string) => `"${s.replace(/["\\]/g, "\\$&").replace(/\n/g, " ")}"`;

export interface PrintOptions {
  /** Left of the running head: the title. */
  head: string;
  /** Right of the running head: the section or sections. */
  section: string;
  /** Document title, used as the default file name when printing to PDF. */
  title: string;
}

/** Prints `view` (the As printed view's content element) with a running head and page numbers. */
export async function printView(view: HTMLElement, options: PrintOptions): Promise<void> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const styles = Array.from(document.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]'))
    .map((e) => e.outerHTML)
    .join("\n");
  const copy = view.cloneNode(true) as HTMLElement;
  copy.removeAttribute("contenteditable");
  for (const e of copy.querySelectorAll("[contenteditable]")) e.removeAttribute("contenteditable");
  for (const e of copy.querySelectorAll(".ProseMirror-trailingBreak, .ProseMirror-separator")) e.remove();
  doc.open();
  doc.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><base href="${document.baseURI}"><title></title>${styles}
<style>
@page {
  size: letter;
  margin: 0.9in 1in;
  @top-left { content: ${cssString(options.head)}; font: 9pt Georgia, "Times New Roman", serif; color: #555; }
  @top-right { content: ${cssString(options.section)}; font: bold 9pt Georgia, "Times New Roman", serif; color: #555; }
  @bottom-center { content: "Page " counter(page) " of " counter(pages); font: 9pt Georgia, "Times New Roman", serif; color: #555; }
}
html, body { margin: 0; background: #fff; display: block !important; height: auto !important; overflow: visible !important; }
.uslm-editor, .uslm-editor .uslm { display: block; height: auto; overflow: visible; }
.uslm-editor .uslm .ProseMirror { padding: 0; min-height: 0; box-shadow: none; }
.uslm-editor .uslm-section { break-inside: auto; }
.uslm-editor .uslm-section > .uslm-heading { break-after: avoid; }
</style></head><body><div class="uslm-editor"><div class="uslm"></div></div></body></html>`);
  doc.close();
  doc.title = options.title;
  doc.querySelector(".uslm")!.append(doc.importNode(copy, true));
  await Promise.all(
    Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).map(
      (l) => new Promise((done) => (l.sheet ? done(null) : ((l.onload = l.onerror = () => done(null))))),
    ),
  );
  await doc.fonts?.ready;
  const win = frame.contentWindow!;
  await new Promise<void>((done) => {
    const finish = () => {
      frame.remove();
      done();
    };
    win.addEventListener("afterprint", () => setTimeout(finish, 0), { once: true });
    win.focus();
    win.print();
    // Browsers whose print() returns before printing still fire afterprint; this is the fallback.
    setTimeout(() => frame.isConnected && finish(), 60_000);
  });
}

let fonts: Promise<PdfFonts> | undefined;
/** The four Tinos faces, fetched once. */
export function pdfFonts(): Promise<PdfFonts> {
  fonts ??= Promise.all(
    [regularUrl, boldUrl, italicUrl, boldItalicUrl].map(async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`Could not load the PDF font ${url}: HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    }),
  ).then(([regular, bold, italic, boldItalic]) => ({ regular, bold, italic, boldItalic }));
  fonts.catch(() => (fonts = undefined));
  return fonts;
}

/** USLM XML → PDF bytes in the embedded Tinos faces. pdf-lib is loaded on first use. */
export async function makePdf(xml: string, options: { head: string; title: string }): Promise<Uint8Array> {
  const [{ toPdf }, f] = await Promise.all([import("../core/pdf.js"), pdfFonts()]);
  return toPdf(xml, { ...options, fonts: f });
}
