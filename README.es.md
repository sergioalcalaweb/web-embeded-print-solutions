# PoC: imprimir una UI de Next.js (`@media print`) embebida en una app iOS

> 🇺🇸 English version: [README.md](README.md)

Esta prueba de concepto comprueba cómo se puede imprimir (o exportar como PDF) una página de Next.js con estilos `@media print` cuando se muestra dentro de una app iOS nativa. La app iOS abre la misma página de cuatro formas distintas para compararlas.

```
web-next/   Next.js 16 — ruta /print con un botón "Print" (window.print()),
            un botón "Share PDF" (PDF en el cliente + navigator.share) y estilos @media print
ios-app/    App iOS nativa (SwiftUI, iOS 17+) con cuatro formas de abrir esa ruta
```

## Resumen de resultados

Probado en el simulador de iOS (iPhone 17, Xcode 27).

| # | Opción en la app | ¿Requiere código nativo? | Resultado |
|---|---|---|---|
| 1 | Open in WKWebView (with print bridge) | Sí (poco) | ✅ `window.print()` abre el diálogo nativo de AirPrint. Se aplica `@media print`. |
| 2 | Open in WKWebView (no bridge) | No | ❌ `window.print()` no hace nada. Ni diálogo ni error. |
| 3 | Open in SFSafariViewController | Una línea para presentarlo | ✅ Es Safari, así que `window.print()` funciona de forma nativa. |
| 4 | WKWebView: PDF + navigator.share (web only) | No | ✅ La página genera un PDF con sus estilos `@media print` y abre la hoja de compartir de iOS (Imprimir, Guardar en Archivos, Mail…). |

**Cómo elegir:**
- **Controlas la app iOS y quieres un diálogo de impresión real:** usa la opción 1. Tu código web sigue llamando a `window.print()`.
- **No puedes tocar la app nativa, o necesitas un archivo:** usa la opción 4.
- **Solo necesitas mostrar la página, sin integrarla con la app:** usa la opción 3.

---

## Cómo correrlo

### Web
```bash
cd web-next
npm install
npm run dev          # escucha en 0.0.0.0:3000
```
Abre http://localhost:3000/print en un navegador de escritorio y presiona Cmd+P para revisar los estilos `@media print`.

### iOS
```bash
cd ios-app
xcodegen generate    # solo si cambias project.yml
open PrintPoC.xcodeproj
```
- **Simulador:** la URL por defecto `http://localhost:3000/print` funciona tal cual.
- **iPhone físico:** cambia la URL a `http://<IP-de-tu-Mac>:3000/print` (misma red Wi-Fi) y elige tu Team en Signing & Capabilities.

El `Info.plist` de la app permite HTTP sin cifrar hacia direcciones locales (`NSAllowsLocalNetworking`, `NSAllowsArbitraryLoadsInWebContent`). También incluye `NSLocalNetworkUsageDescription`, porque iOS pide permiso antes de que una app se comunique con equipos de la red local. Next.js necesita `allowedDevOrigins` en `next.config.ts` para que el servidor de desarrollo acepte peticiones desde una IP de la red local.

### La página de prueba (`/print`)
- **Partes solo de pantalla:** una barra de app, un aviso y los botones, que `@media print` oculta.
- **El documento:** una cotización de ejemplo. Al imprimir pasa a blanco y negro, pierde las sombras, muestra siempre todas las columnas de la tabla (una se oculta en pantallas de móvil) y agrega un pie que solo existe en papel.
- **Diagnóstico:** la página muestra qué entorno detecta (WKWebView con o sin puente, o Safari) y registra `window.print()`, `beforeprint`, `afterprint` y los eventos del PDF.

---

## Opción 1 — WKWebView con puente nativo de impresión

### Por qué hace falta
En iOS, WKWebView no implementa `window.print()`. La llamada regresa de inmediato y no pasa nada (ver opción 2). No existe ningún método de `WKUIDelegate` para peticiones de impresión, así que la app tiene que interceptar la llamada por su cuenta.

### Cómo funciona
1. Al iniciar el documento, la app inyecta un `WKUserScript` que reemplaza `window.print` por una función que manda un mensaje al código nativo mediante `window.webkit.messageHandlers`.
2. Un `WKScriptMessageHandler` recibe el mensaje y muestra `UIPrintInteractionController`.
3. El contenido a imprimir sale de `webView.viewPrintFormatter()`. Ese formateador dibuja la página con el media type **print**, así que tus reglas `@media print` y `@page` se aplican igual que en Safari.

El código web no cambia: sigue llamando a `window.print()`.

### Código (Swift)
Versión completa: [ios-app/PrintPoC/WebViewScreen.swift](ios-app/PrintPoC/WebViewScreen.swift)

```swift
import SwiftUI
import WebKit

struct PrintableWebView: UIViewRepresentable {
    let url: URL
    static let handlerName = "nativePrint"

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()

        // 1. Reemplaza window.print() antes de que corra cualquier script de la página.
        let js = """
        (function () {
          window.__nativePrintBridge = true; // le avisa a la página que existe el puente
          window.print = function () {
            window.webkit.messageHandlers.\(Self.handlerName).postMessage(document.title || "");
          };
        })();
        """
        config.userContentController.addUserScript(
            WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        // 2. Escucha el mensaje.
        config.userContentController.add(context.coordinator, name: Self.handlerName)

        let webView = WKWebView(frame: .zero, configuration: config)
        context.coordinator.webView = webView
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        // add(_:name:) retiene el handler; hay que quitarlo para evitar una fuga de memoria.
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: handlerName)
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        weak var webView: WKWebView?

        func userContentController(_ controller: WKUserContentController,
                                   didReceive message: WKScriptMessage) {
            guard message.name == PrintableWebView.handlerName, let webView else { return }

            // 3. Muestra el diálogo nativo de impresión.
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = (message.body as? String) ?? "Document"

            let printController = UIPrintInteractionController.shared
            printController.printInfo = info
            printController.printFormatter = webView.viewPrintFormatter() // respeta @media print

            // Opcional: dispara los eventos que la página recibiría en un navegador.
            webView.evaluateJavaScript("window.dispatchEvent(new Event('beforeprint'))")
            printController.present(animated: true) { _, _, _ in
                webView.evaluateJavaScript("window.dispatchEvent(new Event('afterprint'))")
            }
        }
    }
}
```

En apps con UIKit los pasos son los mismos: configura `WKWebViewConfiguration` antes de crear el `WKWebView` y usa un view controller como handler de mensajes.

### A tener en cuenta
- **iPad:** usa `present(from:in:animated:)` (desde un rectángulo o un botón de barra) en lugar de `present(animated:)`, para que el diálogo salga como popover.
- **Frames:** `forMainFrameOnly: true` solo modifica la página principal. Ponlo en `false` si `window.print()` se llama desde un iframe.
- **Guardar un PDF sin el diálogo:** `webView.createPDF(...)` dibuja con estilos de **pantalla**, así que ignora `@media print`. Para guardar lo que *se imprimiría*, dibuja `viewPrintFormatter()` con un `UIPrintPageRenderer` en un contexto PDF. La PoC lo hace en su función `exportPDF`, que solo existe en builds de depuración.

---

## Opción 2 — WKWebView sin puente (caso de control)

### Qué pasa
La página carga normal y el botón llama a `window.print()`, pero iOS no hace nada: ni diálogo, ni eventos `beforeprint`/`afterprint`, ni error de JavaScript. El usuario vería un botón que parece descompuesto.

### Por qué
`window.print()` necesita que la app anfitriona ofrezca la interfaz de impresión. Safari lo hace; un WKWebView solo en iOS no, y WebKit no le da a la app ningún punto público para atender la petición. Esta opción existe para mostrar el comportamiento por defecto que las opciones 1, 3 y 4 resuelven.

### Cómo sabe la página en qué entorno está
```ts
const w = window as any;
if (w.__nativePrintBridge) {
  // WKWebView con el puente nativo (opción 1)
} else if (w.webkit?.messageHandlers || !/Safari\//.test(navigator.userAgent)) {
  // WKWebView sin puente: window.print() no hará nada → ofrece el flujo de PDF/compartir
} else {
  // Safari, SFSafariViewController o un navegador de escritorio
}
```
El user agent de un WKWebView no incluye `Safari/`; el de Safari y SFSafariViewController sí. `window.webkit.messageHandlers` solo existe cuando la app registra al menos un handler.

---

## Opción 3 — SFSafariViewController

### Qué pasa
La página se abre dentro de la app en un view controller de Safari. Al tocar **Print** se abre el diálogo de impresión del propio Safari. Se aplica `@media print` y no hace falta código extra del lado web.

### Por qué funciona
SFSafariViewController es Safari corriendo en un proceso aparte. Soporta todo lo que soporta Safari, incluidos `window.print()`, la Web Share API y el autollenado. Desde iOS 11 ya no comparte cookies con la app de Safari.

### Código (Swift)
Versión completa: [ios-app/PrintPoC/SafariView.swift](ios-app/PrintPoC/SafariView.swift)

```swift
import SwiftUI
import SafariServices

struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

// Uso
.fullScreenCover(item: $safariURL) { url in SafariView(url: url).ignoresSafeArea() }
```

### Ventajas y desventajas
- **Sin integración con la app:** no puedes inyectar JavaScript, leer la página ni intercambiar mensajes con ella. Tampoco puedes ocultar la barra de Safari ni personalizar mucho la interfaz.
- **Solo URLs web:** carga únicamente direcciones `http`/`https` (nada de HTML local), y el usuario siempre ve la URL.
- **Ideal para:** páginas que solo quieres *mostrar*, no pantallas que forman parte de tu app.

---

## Opción 4 — PDF en el cliente + `navigator.share` (solo web)

### Qué pasa
La página tiene un botón **Share PDF**. Al tocarlo, la página genera en el navegador un PDF de sí misma, aplicando las mismas reglas `@media print`, y pasa el archivo a `navigator.share()`. iOS muestra su hoja de compartir nativa, que incluye **Imprimir**, **Guardar en Archivos**, Mail, AirDrop, etc. Funcionó en un WKWebView normal, sin código nativo: en la prueba, un PDF de 1 página de unos 190 KB estuvo listo en unos 150–280 ms.

### Librerías
```bash
npm install html2canvas-pro jspdf
```
| Librería | Versión usada | Para qué |
|---|---|---|
| [`html2canvas-pro`](https://www.npmjs.com/package/html2canvas-pro) | 2.6 | Dibuja el DOM en un `<canvas>`. Es un fork mantenido de `html2canvas` que soporta CSS moderno, como los colores `oklch()`/`lab()`. |
| [`jspdf`](https://www.npmjs.com/package/jspdf) | 4.2 | Arma el PDF a partir de las imágenes del canvas. |

Las dos se cargan con `import()` dinámico al tocar el botón, así que no aumentan el bundle inicial de la página.

### Cómo reutiliza `@media print` sin duplicar CSS
html2canvas siempre dibuja con estilos de **pantalla**. Para obtener la versión impresa, el código:
1. Lee todas las hojas de estilo y copia las reglas de cada bloque `@media print { … }`.
2. Le pide a html2canvas que dibuje la página al ancho del área imprimible de una hoja carta, para que el diseño sea el del papel y no el de la pantalla del teléfono.
3. En el callback `onclone` de html2canvas, agrega esas reglas **sin** la condición de media al documento clonado. La página visible nunca cambia.
4. Corta el canvas resultante en tiras del alto de una página y agrega cada una a un PDF tamaño carta con márgenes de 16 mm, igual que `@page { margin: 16mm }`.

### Código (TypeScript)
Versión completa: [web-next/src/app/print/pdf.ts](web-next/src/app/print/pdf.ts) (botón: [PrintButton.tsx](web-next/src/app/print/PrintButton.tsx))

```ts
const PAGE_W = 612, PAGE_H = 792;            // Carta, en puntos
const MARGIN = (16 / 25.4) * 72;              // 16 mm
const RENDER_WIDTH_PX = Math.round(((PAGE_W - MARGIN * 2) / 72) * 96);

// 1. Copia el contenido de cada bloque @media print.
function collectPrintCss(): string {
  const out: string[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        if (/\bprint\b/.test(rule.media.mediaText)) {
          for (const inner of Array.from(rule.cssRules)) out.push(inner.cssText);
        } else walk(rule.cssRules);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try { walk(sheet.cssRules); } catch { /* hoja de otro origen: se omite */ }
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

  // 2–3. Dibuja un clon de la página con las reglas de impresión aplicadas.
  const canvas = await html2canvas(document.body, {
    scale: 2,
    backgroundColor: "#ffffff",
    windowWidth: RENDER_WIDTH_PX,
    width: RENDER_WIDTH_PX,
    ignoreElements: (el) => el.tagName === "NEXTJS-PORTAL" || el.hasAttribute("data-pdf-ignore"),
    onclone: (doc) => {
      const style = doc.createElement("style");
      style.textContent = printCss;
      doc.head.appendChild(style);
    },
  });

  // 4. Corta el canvas en páginas.
  const pdf = new jsPDF({ unit: "pt", format: "letter" });
  const contentW = PAGE_W - MARGIN * 2;
  const contentH = PAGE_H - MARGIN * 2;
  const pxPerPt = canvas.width / contentW;
  const sliceH = Math.floor(contentH * pxPerPt);

  for (let y = 0, page = 0; y < canvas.height; y += sliceH, page++) {
    const h = Math.min(sliceH, canvas.height - y);
    const slice = document.createElement("canvas");
    slice.width = canvas.width;
    slice.height = h;
    slice.getContext("2d")!.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (page > 0) pdf.addPage();
    pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", MARGIN, MARGIN, contentW, h / pxPerPt);
  }

  return new File([pdf.output("blob")], fileName, { type: "application/pdf" });
}

// Comparte con la Web Share API; si no se pueden compartir archivos, lo descarga.
export async function sharePdf(file: File) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return "shared";
    } catch (err) {
      const name = (err as DOMException).name;
      if (name === "AbortError") return "cancelled";         // el usuario cerró la hoja
      if (name === "NotAllowedError") return "needs-gesture"; // el toque "caducó" (ver abajo)
      throw err;
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  return "downloaded";
}
```

Cómo llamarlo desde un componente cliente:
```tsx
"use client";
<button onClick={async () => sharePdf(await createPagePdf("quote-2026-0042.pdf"))}>
  Share PDF
</button>
```

### A tener en cuenta
- **Gesto del usuario:** Safari solo permite `navigator.share()` poco después de un toque del usuario. Si generar el PDF tarda demasiado, la llamada falla con `NotAllowedError`. La PoC conserva el archivo ya generado y cambia el botón a "PDF ready · Share", para que el siguiente toque comparta al instante. En páginas pesadas, genera el PDF por adelantado.
- **El PDF es una imagen:** el texto no se puede seleccionar ni buscar, y el tamaño del archivo crece con el largo de la página. Si necesitas texto real, usa una librería que arme el PDF a partir de datos, como `@react-pdf/renderer`. La desventaja es mantener ese diseño aparte de `@media print`.
- **Lo que html2canvas no puede dibujar:** imágenes de otro origen sin CORS, contenido de `<iframe>` y algunas propiedades de CSS (ciertos filtros y usos de `background-clip`) pueden faltar o verse distinto. Revisa tus páginas reales.
- **Las reglas `@page`**, como tamaño de hoja y márgenes, no se leen del CSS. El tamaño y los márgenes se fijan en el código y deben coincidir con tu `@page`.
- **La hoja de compartir** la muestra WebKit por sí mismo, tanto en WKWebView como en SFSafariViewController, así que la app no necesita código para esta opción.

---

## Hooks de prueba (solo builds DEBUG, para automatizar el simulador)

Los builds DEBUG de la app aceptan argumentos de lanzamiento, para probar cada opción desde la terminal sin tocar la pantalla:

```bash
xcrun simctl launch <udid> com.example.printpoc -autoMode bridge -autoClick print -exportPDF YES
```
| Argumento | Efecto |
|---|---|
| `-autoMode bridge\|plain\|safari\|webshare` | Abre esa opción al arrancar la app (opciones 1, 2, 3, 4). |
| `-autoClick print\|share` | Pulsa ese botón de la página cuando termina de cargar (solo WKWebView). `-autoPrint YES` equivale a `-autoClick print`. |
| `-exportPDF YES` | Con el puente, guarda lo que se imprimiría en `Documents/print-preview.pdf` dentro del contenedor de la app. |

Para ver el resultado impreso sin impresora, usa la vista previa del diálogo de impresión (pellizca la miniatura para agrandarla) o *Guardar en Archivos*.
