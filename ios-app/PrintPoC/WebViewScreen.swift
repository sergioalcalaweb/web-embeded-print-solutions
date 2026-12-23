import SwiftUI
import WebKit

struct WebViewScreen: View {
    let target: WebTarget
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PrintableWebView(url: target.url, bridge: target.bridge)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(target.title ?? (target.bridge ? "WKWebView + bridge" : "WKWebView"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Close") { dismiss() }
                    }
                }
        }
    }
}

/// WKWebView que (opcionalmente) reemplaza `window.print()` por un mensaje al código nativo,
/// el cual presenta UIPrintInteractionController con `viewPrintFormatter()` del WebView.
struct PrintableWebView: UIViewRepresentable {
    let url: URL
    let bridge: Bool

    static let handlerName = "nativePrint"

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()

        if bridge {
            let js = """
            (function () {
              window.__nativePrintBridge = true;
              window.print = function () {
                window.webkit.messageHandlers.\(Self.handlerName).postMessage(document.title || "");
              };
            })();
            """
            let script = WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            config.userContentController.addUserScript(script)
            config.userContentController.add(context.coordinator, name: Self.handlerName)
        }

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isInspectable = true // Safari > Desarrollo para depurar
        webView.navigationDelegate = context.coordinator
        context.coordinator.webView = webView
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: handlerName)
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        weak var webView: WKWebView?

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == PrintableWebView.handlerName, let webView else { return }
            let title = (message.body as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Document"
            presentPrint(for: webView, jobName: title)
        }

        private func presentPrint(for webView: WKWebView, jobName: String) {
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = jobName

            print("[PoC] window.print() intercepted → presenting UIPrintInteractionController")
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "exportPDF") { exportPDF(from: webView) }
            #endif

            let controller = UIPrintInteractionController.shared
            controller.printInfo = info
            // El formateador del WKWebView renderiza con el media type "print", así que aplica @media print.
            controller.printFormatter = webView.viewPrintFormatter()

            webView.evaluateJavaScript("window.dispatchEvent(new Event('beforeprint'))")
            controller.present(animated: true) { _, completed, error in
                if let error { print("Print error: \(error)") }
                print("Print completed: \(completed)")
                webView.evaluateJavaScript("window.dispatchEvent(new Event('afterprint'))")
            }
        }

        #if DEBUG
        /// Renderiza con el mismo formateador que usa AirPrint y lo guarda en Documents/print-preview.pdf.
        private func exportPDF(from webView: WKWebView) {
            let renderer = UIPrintPageRenderer()
            renderer.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
            let paper = CGRect(x: 0, y: 0, width: 612, height: 792) // Carta
            renderer.setValue(paper, forKey: "paperRect")
            renderer.setValue(paper.insetBy(dx: 36, dy: 36), forKey: "printableRect")

            let data = NSMutableData()
            UIGraphicsBeginPDFContextToData(data, paper, nil)
            renderer.prepare(forDrawingPages: NSRange(location: 0, length: renderer.numberOfPages))
            for page in 0..<renderer.numberOfPages {
                UIGraphicsBeginPDFPage()
                renderer.drawPage(at: page, in: UIGraphicsGetPDFContextBounds())
            }
            UIGraphicsEndPDFContext()

            let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("print-preview.pdf")
            data.write(to: url, atomically: true)
            print("[PoC] PDF exported (\(renderer.numberOfPages) pages): \(url.path)")
        }
        #endif

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            print("[PoC] Page loaded: \(webView.url?.absoluteString ?? "-")")
            #if DEBUG
            // -autoClick print|share (o -autoPrint YES): pulsa ese botón de la página como lo haría el usuario.
            let defaults = UserDefaults.standard
            let action = defaults.string(forKey: "autoClick") ?? (defaults.bool(forKey: "autoPrint") ? "print" : nil)
            if let action, webView.url?.scheme?.hasPrefix("http") == true {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                    webView.evaluateJavaScript("document.querySelector('[data-action=\"\(action)\"]').click(); 'clicked \(action)'") { result, error in
                        print("[PoC] Auto click: \(result ?? "-") \(error.map { "\($0)" } ?? "")")
                    }
                }
            }
            #endif
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            showError(error, in: webView)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            showError(error, in: webView)
        }

        private func showError(_ error: Error, in webView: WKWebView) {
            let html = """
            <meta name="viewport" content="width=device-width">
            <body style="font-family:-apple-system;padding:24px">
            <h3>Could not load the page</h3><p>\(error.localizedDescription)</p>
            <p>Is <code>npm run dev</code> running? On a physical iPhone use your Mac’s IP address instead of localhost.</p>
            </body>
            """
            webView.loadHTMLString(html, baseURL: nil)
        }
    }
}
