import SwiftUI

@main
struct MarkdownPadApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var workspace = Workspace.shared

    var body: some Scene {
        Window("MarkdownPad", id: "main") {
            MainView()
                .environmentObject(workspace)
                .frame(minWidth: 780, minHeight: 480)
                .preferredColorScheme(workspace.effectiveColorScheme)
        }
        .defaultSize(width: 1200, height: 800)
        .commands {
            AppCommands(ws: workspace)
        }

        Settings {
            SettingsView()
                .environmentObject(workspace)
        }
    }
}
