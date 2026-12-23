# PoC: printing a Next.js UI (`@media print`) embedded in an iOS app

> 🇪🇸 Versión en español: [README.es.md](README.es.md)

This proof of concept checks how a Next.js page styled with `@media print` can be printed (or exported as a PDF) when it is shown inside a native iOS app. The iOS app opens the same page in four different ways so they can be compared side by side.

```
web-next/   Next.js 16 — /print route with a "Print" button (window.print()),
            a "Share PDF" button (client-side PDF + navigator.share) and @media print styles
ios-app/    Native iOS app (SwiftUI, iOS 17+) with four ways to open that route
```

## Summary of results

Tested on the iOS simulator (iPhone 17, Xcode 27).

| # | Option in the app | Native code needed | Result |
|---|---|---|---|
| 1 | Open in WKWebView (with print bridge) | Yes (small) | ✅ `window.print()` opens the native AirPrint dialog. `@media print` is applied. |
| 2 | Open in WKWebView (no bridge) | No | ❌ `window.print()` does nothing. No dialog and no error. |
| 3 | Open in SFSafariViewController | One line to present it | ✅ It is Safari, so `window.print()` works natively. |
| 4 | WKWebView: PDF + navigator.share (web only) | No | ✅ The page builds a PDF with its `@media print` styles and opens the iOS share sheet (Print, Save to Files, Mail…). |

**How to choose:**
- **You control the iOS app and want a real print dialog:** use option 1. Your web code keeps calling `window.print()`.
- **You can't touch the native app, or you need a file:** use option 4.
- **You only need to show the page and don't need app integration:** use option 3.

---

## Running it

### Web
```bash
cd web-next
npm install
npm run dev          # listens on 0.0.0.0:3000
```
Open http://localhost:3000/print in a desktop browser and press Cmd+P to check the `@media print` styles.

### iOS
```bash
cd ios-app
xcodegen generate    # only needed if you change project.yml
open PrintPoC.xcodeproj
```
- **Simulator:** the default URL `http://localhost:3000/print` works as is.
- **Physical iPhone:** change the URL to `http://<your-Mac-IP>:3000/print` (same Wi-Fi network) and pick your Team under Signing & Capabilities.

The app's `Info.plist` allows plain HTTP to local addresses (`NSAllowsLocalNetworking`, `NSAllowsArbitraryLoadsInWebContent`). It also includes `NSLocalNetworkUsageDescription`, because iOS asks for permission before an app talks to devices on the local network. Next.js needs `allowedDevOrigins` in `next.config.ts` so the dev server accepts requests from a LAN IP.

### The test page (`/print`)
- **Screen-only parts:** an app bar, a notice and the buttons are hidden by `@media print`.
- **The document:** a sample quote. When printed it switches to black and white, drops shadows, always shows every table column (one is hidden on mobile screens) and adds a footer that only exists on paper.
- **Diagnostics:** the page shows which environment it detects (WKWebView with or without bridge, or Safari) and logs `window.print()`, `beforeprint`, `afterprint` and PDF events.

---

## Option 1 — WKWebView with a native print bridge

### Why it is needed
WKWebView on iOS does not implement `window.print()`. The call returns right away and nothing happens (see option 2). There is no `WKUIDelegate` method for print requests, so the app has to catch the call itself.

### How it works
1. At document start, the app injects a `WKUserScript` that replaces `window.print` with a function that sends a message to native code through `window.webkit.messageHandlers`.
2. A `WKScriptMessageHandler` receives the message and shows `UIPrintInteractionController`.
3. The print content comes from `webView.viewPrintFormatter()`. That formatter renders the page with the **print** media type, so your `@media print` and `@page` rules apply exactly as in Safari.

The web code does not change: it still calls `window.print()`.

### Code (Swift)
Full version: [ios-app/PrintPoC/WebViewScreen.swift](ios-app/PrintPoC/WebViewScreen.swift)

```swift
import SwiftUI
import WebKit

struct PrintableWebView: UIViewRepresentable {
    let url: URL
    static let handlerName = "nativePrint"

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()

        // 1. Replace window.print() before any page script runs.
        let js = """
        (function () {
          window.__nativePrintBridge = true; // lets the page know the bridge exists
          window.print = function () {
            window.webkit.messageHandlers.\(Self.handlerName).postMessage(document.title || "");
          };
        })();
        """
        config.userContentController.addUserScript(
            WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        // 2. Listen for the message.
        config.userContentController.add(context.coordinator, name: Self.handlerName)

        let webView = WKWebView(frame: .zero, configuration: config)
        context.coordinator.webView = webView
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        // add(_:name:) retains the handler; remove it to avoid a leak.
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: handlerName)
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        weak var webView: WKWebView?

        func userContentController(_ controller: WKUserContentController,
                                   didReceive message: WKScriptMessage) {
            guard message.name == PrintableWebView.handlerName, let webView else { return }

            // 3. Show the native print dialog.
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = (message.body as? String) ?? "Document"

            let printController = UIPrintInteractionController.shared
            printController.printInfo = info
            printController.printFormatter = webView.viewPrintFormatter() // honors @media print

            // Optional: fire the events the page would get in a browser.
            webView.evaluateJavaScript("window.dispatchEvent(new Event('beforeprint'))")
            printController.present(animated: true) { _, _, _ in
                webView.evaluateJavaScript("window.dispatchEvent(new Event('afterprint'))")
            }
        }
    }
}
```

UIKit apps follow the same steps: set up the `WKWebViewConfiguration` before creating the `WKWebView`, and use a view controller as the message handler.

### Things to keep in mind
- **iPad:** call `present(from:in:animated:)` (from a rect or a bar button) instead of `present(animated:)`, so the dialog shows as a popover.
- **Frames:** `forMainFrameOnly: true` only patches the top-level page. Set it to `false` if `window.print()` is called from an iframe.
- **Saving a PDF without the dialog:** `webView.createPDF(...)` renders with **screen** styles, so it ignores `@media print`. To save what *would* print, draw `viewPrintFormatter()` through a `UIPrintPageRenderer` into a PDF context. The PoC does this in its debug-only `exportPDF` function.

---

## Option 2 — WKWebView without a bridge (control case)

### What happens
The page loads normally and the button calls `window.print()`, but iOS does nothing: no dialog, no `beforeprint`/`afterprint` events, no JavaScript error. Users would see a button that seems broken.

### Why
`window.print()` needs a host app to provide the print UI. Safari does that; a bare WKWebView on iOS does not, and WebKit gives the app no public hook to handle the request. This option is there to show the default behavior that options 1, 3 and 4 work around.

### How the page tells which environment it is in
```ts
const w = window as any;
if (w.__nativePrintBridge) {
  // WKWebView with the native bridge (option 1)
} else if (w.webkit?.messageHandlers || !/Safari\//.test(navigator.userAgent)) {
  // WKWebView without a bridge: window.print() will do nothing → offer the PDF/share flow instead
} else {
  // Safari, SFSafariViewController or a desktop browser
}
```
A WKWebView's user agent doesn't include `Safari/`; Safari and SFSafariViewController do. `window.webkit.messageHandlers` only exists after the app registers at least one handler.

---

## Option 3 — SFSafariViewController

### What happens
The page opens inside the app in a Safari view controller. Tapping **Print** opens Safari's own print dialog. `@media print` applies, and no extra code is needed on the web side.

### Why it works
SFSafariViewController is Safari running out of process. It supports everything Safari supports, including `window.print()`, the Web Share API and AutoFill. Since iOS 11 it no longer shares cookies with the Safari app.

### Code (Swift)
Full version: [ios-app/PrintPoC/SafariView.swift](ios-app/PrintPoC/SafariView.swift)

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

// Usage
.fullScreenCover(item: $safariURL) { url in SafariView(url: url).ignoresSafeArea() }
```

### Trade-offs
- **No integration with the app:** you can't inject JavaScript, read the page or exchange messages with it. You also can't hide Safari's toolbar or customize the UI much.
- **Web URLs only:** it loads `http`/`https` addresses only (no local HTML), and the user always sees the URL.
- **Best fit:** pages you just want to *show*, not screens that are part of your app.

---

## Option 4 — Client-side PDF + `navigator.share` (web only)

### What happens
The page has a **Share PDF** button. When tapped, the page builds a PDF from itself in the browser, applying the same `@media print` rules, and passes the file to `navigator.share()`. iOS then shows its native share sheet, which includes **Print**, **Save to Files**, Mail, AirDrop and so on. It worked in a plain WKWebView with no native code: in the test, a 1-page PDF of about 190 KB was ready in about 150–280 ms.

### Libraries
```bash
npm install html2canvas-pro jspdf
```
| Library | Version used | Role |
|---|---|---|
| [`html2canvas-pro`](https://www.npmjs.com/package/html2canvas-pro) | 2.6 | Draws the DOM onto a `<canvas>`. A maintained fork of `html2canvas` that supports modern CSS such as `oklch()`/`lab()` colors. |
| [`jspdf`](https://www.npmjs.com/package/jspdf) | 4.2 | Builds the PDF from the canvas images. |

Both are loaded with dynamic `import()` when the button is tapped, so they don't add to the page's initial bundle.

### How it reuses `@media print` without duplicating CSS
html2canvas always renders with **screen** styles. To get print output, the code:
1. Reads every stylesheet and copies the rules inside each `@media print { … }` block.
2. Asks html2canvas to render the page at the width of the printable area of a Letter page, so the layout matches paper rather than the phone screen.
3. In html2canvas's `onclone` callback, adds those rules **without** the media condition to the cloned document. The visible page never changes.
4. Cuts the resulting canvas into page-sized slices and adds each slice to a Letter PDF with 16 mm margins, matching `@page { margin: 16mm }`.

### Code (TypeScript)
Full version: [web-next/src/app/print/pdf.ts](web-next/src/app/print/pdf.ts) (button: [PrintButton.tsx](web-next/src/app/print/PrintButton.tsx))

```ts
const PAGE_W = 612, PAGE_H = 792;            // Letter, in points
const MARGIN = (16 / 25.4) * 72;              // 16 mm
const RENDER_WIDTH_PX = Math.round(((PAGE_W - MARGIN * 2) / 72) * 96);

// 1. Copy the contents of every @media print block.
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
    try { walk(sheet.cssRules); } catch { /* cross-origin sheet: skip */ }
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

  // 2–3. Render a clone of the page with the print rules applied.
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

  // 4. Slice the canvas into pages.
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

// Share with the Web Share API; download the file if sharing files isn't supported.
export async function sharePdf(file: File) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return "shared";
    } catch (err) {
      const name = (err as DOMException).name;
      if (name === "AbortError") return "cancelled";         // user closed the sheet
      if (name === "NotAllowedError") return "needs-gesture"; // the tap "expired" (see below)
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

Calling it from a client component:
```tsx
"use client";
<button onClick={async () => sharePdf(await createPagePdf("quote-2026-0042.pdf"))}>
  Share PDF
</button>
```

### Things to keep in mind
- **User gesture:** Safari only allows `navigator.share()` shortly after a user tap. If building the PDF takes too long, the call fails with `NotAllowedError`. The PoC keeps the finished file and changes the button to "PDF ready · Share", so the next tap shares right away. For heavy pages, build the PDF ahead of time.
- **The PDF is an image:** text can't be selected or searched, and file size grows with page length. If you need real text, use a library that lays out a PDF from data, such as `@react-pdf/renderer`. The trade-off is maintaining that layout separately from `@media print`.
- **What html2canvas can't draw:** cross-origin images without CORS, `<iframe>` content and a few CSS features (some filters, some `background-clip` uses) may be missing or look different. Check your real pages.
- **`@page` rules** such as page size and margins are not read from CSS. Paper size and margins are set in the code and must match your `@page`.
- **The share sheet** is shown by WebKit itself, both in WKWebView and in SFSafariViewController, so the app needs no code for this option.

---

## Debug-only test hooks (simulator automation)

DEBUG builds of the app accept launch arguments, so each option can be tested from the command line without tapping:

```bash
xcrun simctl launch <udid> com.example.printpoc -autoMode bridge -autoClick print -exportPDF YES
```
| Argument | Effect |
|---|---|
| `-autoMode bridge\|plain\|safari\|webshare` | Opens that option when the app starts (options 1, 2, 3, 4). |
| `-autoClick print\|share` | Taps that button on the page once it loads (WKWebView only). `-autoPrint YES` is the same as `-autoClick print`. |
| `-exportPDF YES` | With the bridge, saves what would be printed to `Documents/print-preview.pdf` in the app container. |

To see printed output without a printer, use the preview in the print dialog (pinch the thumbnail to enlarge it) or *Save to Files*.
