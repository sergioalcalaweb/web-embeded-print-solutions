import SwiftUI

@main
struct PrintPoCApp: App {
    init() { setvbuf(stdout, nil, _IOLBF, 0) } // logs línea a línea (útil con simctl --stdout)

    var body: some Scene {
        WindowGroup { ContentView() }
    }
}
