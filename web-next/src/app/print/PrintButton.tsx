"use client";

import { useEffect, useRef, useState } from "react";
import { createPagePdf, sharePdf } from "./pdf";
import styles from "./print.module.css";

const PDF_NAME = "quote-2026-0042.pdf";

export default function PrintButton() {
  const [env, setEnv] = useState("detecting…");
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [readyToShare, setReadyToShare] = useState(false);
  const pdfRef = useRef<File | null>(null);

  const addLog = (msg: string) =>
    setLog((l) => [...l, `${msg} ${new Date().toLocaleTimeString()}`]);

  useEffect(() => {
    const w = window as typeof window & {
      webkit?: { messageHandlers?: Record<string, unknown> };
      __nativePrintBridge?: boolean;
    };
    if (w.__nativePrintBridge) setEnv("WKWebView (with native print bridge)");
    // WKWebView no incluye "Safari/" en su user agent; Safari y SFSafariViewController sí.
    else if (w.webkit?.messageHandlers || !/Safari\//.test(navigator.userAgent)) setEnv("WKWebView (no bridge)");
    else setEnv("Browser / SFSafariViewController");

    const before = () => addLog("beforeprint");
    const after = () => addLog("afterprint");
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  async function onSharePdf() {
    setBusy(true);
    try {
      let file = pdfRef.current;
      if (!file) {
        const t0 = performance.now();
        file = await createPagePdf(PDF_NAME);
        pdfRef.current = file;
        addLog(`PDF generated (${Math.round(file.size / 1024)} KB, ${Math.round(performance.now() - t0)} ms)`);
      }
      const result = await sharePdf(file);
      addLog(`share → ${result}`);
      // Si el navegador pidió un gesto nuevo, el PDF ya está listo: el siguiente toque comparte al instante.
      setReadyToShare(result === "needs-gesture");
      if (result !== "needs-gesture") pdfRef.current = null;
    } catch (err) {
      addLog(`error: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.toolbar}>
      <div className={styles.actions}>
        <button
          data-action="print"
          className={styles.printButton}
          onClick={() => {
            addLog("window.print()");
            window.print();
          }}
        >
          Print
        </button>
        <button
          data-action="share"
          className={`${styles.printButton} ${styles.secondary}`}
          onClick={onSharePdf}
          disabled={busy}
        >
          {busy ? "Generating PDF…" : readyToShare ? "PDF ready · Share" : "Share PDF"}
        </button>
      </div>
      <p className={styles.env}>Environment: {env}</p>
      {log.length > 0 && (
        <ul className={styles.log}>
          {log.map((entry, i) => (
            <li key={i}>{entry}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
