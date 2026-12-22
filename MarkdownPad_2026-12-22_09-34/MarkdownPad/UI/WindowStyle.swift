import SwiftUI
import AppKit

/// 让窗口标题栏透明、窗口底色与编辑区主题色一致，
/// 这样隐藏工具栏后顶部不会出现一条颜色不同的色带（像 Typora 那样是整块编辑区）。
struct WindowConfigurator: NSViewRepresentable {
    var background: NSColor?
    var hideTitle: Bool = false

    func makeNSView(context: Context) -> NSView {
        let v = NSView()
        DispatchQueue.main.async { apply(v.window) }
        return v
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        DispatchQueue.main.async { apply(nsView.window) }
    }

    private func apply(_ window: NSWindow?) {
        guard let window = window else { return }
        WindowCloseGuard.shared.attach(to: window)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = hideTitle ? .hidden : .visible
        window.styleMask.insert(.fullSizeContentView)
        if let bg = background {
            window.backgroundColor = bg
            window.isOpaque = bg.alphaComponent >= 1
        }
    }
}

/// 点窗口左上角关闭按钮时，应当“先问是否保存、再关闭”。
/// SwiftUI 的窗口默认会先关掉，再由 applicationShouldTerminate 弹框，用户会看到窗口先消失。
/// 这里接管 windowShouldClose，其余代理方法原样转发给 SwiftUI 自己的代理。
final class WindowCloseGuard: NSObject, NSWindowDelegate {
    static let shared = WindowCloseGuard()
    private weak var original: NSWindowDelegate?

    func attach(to window: NSWindow) {
        if window.delegate === self { return }
        original = window.delegate
        window.delegate = self
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        let ok = Workspace.shared.confirmTerminate()
        // 保存或选择“不保存”之后，窗口随即关闭并触发退出，退出流程里不必再问
        if ok { Workspace.shared.skipNextTerminateConfirm = true }
        return ok
    }

    override func responds(to aSelector: Selector!) -> Bool {
        if super.responds(to: aSelector) { return true }
        return original?.responds(to: aSelector) ?? false
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let o = original, o.responds(to: aSelector) { return o }
        return super.forwardingTarget(for: aSelector)
    }
}
