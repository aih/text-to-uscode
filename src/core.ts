/** The conversion functions alone, with no editor and no DOM: for a host's back end or a worker. */
export { fromUslm, toUslm } from "./core/api.js";
export type { FromUslmResult, ToUslmResult, UslmProblem } from "./core/api.js";
export { pdfBlocks, toPdf } from "./core/pdf.js";
export type { Block, PdfFonts, PdfOptions, Run } from "./core/pdf.js";
export { toDocx, visibleLines } from "./core/docx.js";
export type { DocxOptions, DocxResult } from "./core/docx.js";
export { fromDocx } from "./core/docx-import.js";
export type { DocxImportOptions, DocxImportReport, DocxImportResult } from "./core/docx-import.js";
export { executeAmendment, executeBill, lawCitations } from "./core/execute.js";
export type { Amended, Execution, LawSource, Outcome } from "./core/execute.js";
export { redline, redlineDocx, redlineHtml } from "./core/redline.js";
export type { RedParagraph, RedRun, RedlineDocxOptions, RedlineStats } from "./core/redline.js";
export { printBill } from "./core/print-bill.js";
export type { BillPrint } from "./core/print-bill.js";
export { detectKind } from "./core/bill.js";
export type { DocumentKind } from "./core/bill.js";
