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
        window.titlebarAppearsTransparent = true
        window.titleVisibility = hideTitle ? .hidden : .visible
        window.styleMask.insert(.fullSizeContentView)
        if let bg = background {
            window.backgroundColor = bg
            window.isOpaque = bg.alphaComponent >= 1
        }
    }
}
