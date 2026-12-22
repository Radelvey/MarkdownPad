import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        // 我们自己管理标签页，关闭系统的窗口标签。
        NSWindow.allowsAutomaticWindowTabbing = false
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        NSApp.windows.forEach { $0.acceptsMouseMovedEvents = true }
    }

    /// Finder 双击 / 拖到 Dock 图标 / `open -a` 打开文件或文件夹。
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            Workspace.shared.open(url: url)
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        return Workspace.shared.confirmTerminate() ? .terminateNow : .terminateCancel
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }
}
