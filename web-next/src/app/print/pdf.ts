/**
 * Genera un PDF de la página 100% en el cliente, reutilizando las reglas `@media print`.
 *
 * html2canvas solo renderiza con media "screen", así que extraemos el contenido de cada
 * bloque `@media print` de las hojas de estilo y lo inyectamos sin condición en el
 * documento clonado que html2canvas usa para dibujar. El documento real no cambia.
 */

// Carta en puntos (72 por pulgada) y el mismo margen que `@page { margin: 16mm }`.
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = (16 / 25.4) * 72;
// Ancho de render en px CSS (96 dpi) del área imprimible, para que el layout sea el de papel.
const RENDER_WIDTH_PX = Math.round(((PAGE_W - MARGIN * 2) / 72) * 96);

function collectPrintCss(): string {
  const out: string[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        if (/\bprint\b/.test(rule.media.mediaText)) {
          for (const inner of Array.from(rule.cssRules)) out.push(inner.cssText);
        } else {
          walk(rule.cssRules);
        }
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      // Hojas de otro origen no son legibles; se ignoran.
    }
  }
  return out.join("\n");
}

export async function createPagePdf(fileName: string): Promise<File> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas-pro"),
    import("jspdf"),
  ]);

  await document.fonts.ready;
  const printCss = collectPrintCss();

  const canvas = await html2canvas(document.body, {
    scale: 2,
    backgroundColor: "#ffffff",
    windowWidth: RENDER_WIDTH_PX,
    width: RENDER_WIDTH_PX,
    // Indicador de desarrollo de Next.js y cualquier cosa marcada explícitamente.
    ignoreElements: (el) =>
      el.tagName === "NEXTJS-PORTAL" || el.hasAttribute("data-pdf-ignore"),
    onclone: (doc) => {
      const style = doc.createElement("style");
      style.textContent = printCss;
      doc.head.appendChild(style);
      doc.body.style.width = `${RENDER_WIDTH_PX}px`;
      doc.body.style.background = "#fff";
    },
  });

  const pdf = new jsPDF({ unit: "pt", format: "letter", orientation: "portrait" });
  const contentW = PAGE_W - MARGIN * 2;
  const contentH = PAGE_H - MARGIN * 2;
  const pxPerPt = canvas.width / contentW;
  const sliceHeightPx = Math.floor(contentH * pxPerPt);

  // Corta el canvas en tiras del alto de una página para que no invada los márgenes.
  for (let y = 0, page = 0; y < canvas.height; y += sliceHeightPx, page++) {
    const h = Math.min(sliceHeightPx, canvas.height - y);
    const slice = document.createElement("canvas");
    slice.width = canvas.width;
    slice.height = h;
    slice.getContext("2d")!.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (page > 0) pdf.addPage();
    pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", MARGIN, MARGIN, contentW, h / pxPerPt);
  }

  const blob = pdf.output("blob");
  return new File([blob], fileName, { type: "application/pdf" });
}

export type ShareResult = "shared" | "cancelled" | "downloaded" | "needs-gesture";

/** Comparte el PDF con la Web Share API; si no hay soporte para archivos, lo descarga. */
export async function sharePdf(file: File): Promise<ShareResult> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return "shared";
    } catch (err) {
      const name = (err as DOMException).name;
      if (name === "AbortError") return "cancelled";
      // Safari exige un gesto reciente del usuario; si generar el PDF tardó, se pierde.
      if (name === "NotAllowedError") return "needs-gesture";
      throw err;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "downloaded";
}
