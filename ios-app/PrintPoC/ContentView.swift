import SwiftUI

struct ContentView: View {
    // En el simulador "localhost" apunta a tu Mac. En un iPhone físico usa la IP de tu Mac (p. ej. http://192.168.1.11:3000/print).
    @AppStorage("printURL") private var urlString = "http://localhost:3000/print"

    @State private var webViewTarget: WebTarget?
    @State private var safariURL: URL?

    private var url: URL? { URL(string: urlString.trimmingCharacters(in: .whitespaces)) }

    var body: some View {
        NavigationStack {
            Form {
                Section("Next.js route URL") {
                    TextField("http://…/print", text: $urlString)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }

                Section {
                    Button("Open in WKWebView (with print bridge)") {
                        if let url { webViewTarget = WebTarget(url: url, bridge: true) }
                    }
                    Button("Open in WKWebView (no bridge)") {
                        if let url { webViewTarget = WebTarget(url: url, bridge: false) }
                    }
                    Button("Open in SFSafariViewController") {
                        safariURL = url
                    }
                    Button("WKWebView: PDF + navigator.share (web only)") {
                        if let url { webViewTarget = WebTarget(url: url, bridge: false, title: "Web only · PDF") }
                    }
                } header: {
                    Text("Open")
                } footer: {
                    Text("“No bridge” shows what window.print() does in a WKWebView without extra native code. “With print bridge” intercepts window.print() and opens the native AirPrint dialog using the web view’s print formatter, which honors @media print. “Web only” uses no native code: the page builds a PDF with its @media print styles and shares it with navigator.share (“Share PDF” button).")
                }
            }
            .navigationTitle("Print PoC")
            .fullScreenCover(item: $webViewTarget) { target in
                WebViewScreen(target: target)
            }
            .fullScreenCover(item: $safariURL) { url in
                SafariView(url: url).ignoresSafeArea()
            }
            #if DEBUG
            // Hooks de prueba: xcrun simctl launch <udid> com.example.printpoc -autoMode bridge|plain|safari
            .onAppear {
                guard let url, let mode = UserDefaults.standard.string(forKey: "autoMode") else { return }
                switch mode {
                case "bridge": webViewTarget = WebTarget(url: url, bridge: true)
                case "plain": webViewTarget = WebTarget(url: url, bridge: false)
                case "safari": safariURL = url
                case "webshare": webViewTarget = WebTarget(url: url, bridge: false, title: "Web only · PDF")
                default: break
                }
            }
            #endif
        }
    }
}

struct WebTarget: Identifiable {
    let id = UUID()
    let url: URL
    let bridge: Bool
    var title: String? = nil
}

extension URL: @retroactive Identifiable {
    public var id: String { absoluteString }
}

#Preview { ContentView() }
