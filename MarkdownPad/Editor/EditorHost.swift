import SwiftUI
import WebKit

/// 把某个标签页的 WKWebView 挂到 SwiftUI 视图树中。
/// 配合 `.id(tab.id)` 使用：切换标签时重新创建容器，并把对应的 WKWebView 移进来。
struct EditorHost: NSViewRepresentable {
    let controller: EditorController

    func makeNSView(context: Context) -> NSView {
        let container = NSView()
        let web = controller.webView
        web.removeFromSuperview()
        web.frame = container.bounds
        web.autoresizingMask = [.width, .height]
        container.addSubview(web)
        DispatchQueue.main.async {
            controller.focusEditor()
        }
        return container
    }

    func updateNSView(_ nsView: NSView, context: Context) {}
}
