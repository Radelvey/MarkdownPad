import AppKit
import WebKit

/// 打破 WKUserContentController 对 handler 的强引用循环。
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// 支持把 Finder 里的 Markdown 文件 / 文件夹直接拖进编辑区打开（图片仍交给网页处理）。
final class DropWebView: WKWebView {
    private func openableURLs(_ sender: NSDraggingInfo) -> [URL] {
        let objs = sender.draggingPasteboard.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL] ?? []
        return objs.filter { Workspace.isOpenable($0) }
    }

    private func allOpenable(_ sender: NSDraggingInfo) -> Bool {
        let all = sender.draggingPasteboard.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL] ?? []
        return !all.isEmpty && all.allSatisfy { Workspace.isOpenable($0) }
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        return allOpenable(sender) ? .copy : super.draggingEntered(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        return allOpenable(sender) ? .copy : super.draggingUpdated(sender)
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        return allOpenable(sender) ? true : super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if allOpenable(sender) {
            let urls = openableURLs(sender)
            DispatchQueue.main.async {
                urls.forEach { Workspace.shared.open(url: $0) }
            }
            return true
        }
        return super.performDragOperation(sender)
    }
}

/// 封装单个文档的 WKWebView，以及 Swift <-> JavaScript 的双向通信。
final class EditorController: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    weak var tab: DocumentTab?

    private(set) var isReady = false
    private var pending: [() -> Void] = []

    override init() {
        let config = WKWebViewConfiguration()
        let userContent = WKUserContentController()
        config.userContentController = userContent
        webView = DropWebView(frame: .zero, configuration: config)
        super.init()
        userContent.add(WeakScriptHandler(self), name: "bridge")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        #if DEBUG
        if #available(macOS 13.3, *) {
            webView.isInspectable = true
        }
        #endif
        loadPage()
    }

    private func loadPage() {
        isReady = false
        guard let index = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Web") else {
            NSLog("MarkdownPad: 找不到 Web/index.html，请确认 Resources/Web 已加入 Copy Bundle Resources")
            return
        }
        // 授权读取整个文件系统：文档里的相对路径 / 绝对路径图片可能位于任意目录。
        webView.loadFileURL(index, allowingReadAccessTo: URL(fileURLWithPath: "/"))
    }

    // MARK: - Swift -> JS

    func call(_ body: String, args: [String: Any] = [:]) {
        guard isReady else {
            pending.append { [weak self] in self?.call(body, args: args) }
            return
        }
        webView.callAsyncJavaScript(body, arguments: args, in: nil, in: .page) { result in
            if case .failure(let error) = result {
                NSLog("MarkdownPad JS 调用失败: %@", String(describing: error))
            }
        }
    }

    func evaluate(_ body: String, args: [String: Any] = [:], completion: @escaping (Any?) -> Void) {
        let run: () -> Void = { [weak self] in
            guard let self = self else {
                completion(nil)
                return
            }
            self.webView.callAsyncJavaScript(body, arguments: args, in: nil, in: .page) { result in
                switch result {
                case .success(let value):
                    completion(value)
                case .failure(let error):
                    NSLog("MarkdownPad JS 调用失败: %@", String(describing: error))
                    completion(nil)
                }
            }
        }
        if isReady {
            run()
        } else {
            pending.append(run)
        }
    }

    func setMarkdown(_ markdown: String) {
        call("Editor.load(md)", args: ["md": markdown])
    }

    func applyOptions(_ options: [String: Any]) {
        call("Editor.setOptions(o)", args: ["o": options])
    }

    func command(_ name: String, arg: String = "") {
        call("Editor.command(name, arg)", args: ["name": name, "arg": arg])
    }

    func undo() { call("Editor.undo()") }
    func redo() { call("Editor.redo()") }

    func showFind(replace: Bool) {
        call("Editor.showFind(r)", args: ["r": replace])
    }

    func findNext(_ direction: Int) {
        call("Editor.findNext(d)", args: ["d": direction])
    }

    /// 全局搜索结果定位：选中匹配文本并滚动到可见位置。
    func reveal(line: Int, column: Int, length: Int, query: String) {
        call("Editor.revealAt(line, col, len, q)", args: ["line": line, "col": column, "len": length, "q": query])
    }

    func scrollToHeading(_ n: Int) {
        call("Editor.scrollToHeading(n)", args: ["n": n])
    }

    func fetchMarkdown(_ completion: @escaping (String?) -> Void) {
        evaluate("return Editor.getMarkdown()") { value in
            completion(value as? String)
        }
    }

    func focusEditor() {
        guard let window = webView.window else { return }
        window.makeFirstResponder(webView)
    }

    // MARK: - JS -> Swift

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        let workspace = Workspace.shared

        switch type {
        case "ready":
            handleReady()

        case "change":
            if let markdown = body["markdown"] as? String, let tab = tab {
                workspace.documentChanged(tab, markdown: markdown)
            }

        case "outline":
            guard let tab = tab, let raw = body["items"] as? [[String: Any]] else { return }
            tab.outline = raw.compactMap { dict -> OutlineItem? in
                guard let level = (dict["level"] as? NSNumber)?.intValue,
                      let n = (dict["n"] as? NSNumber)?.intValue,
                      let text = dict["text"] as? String else { return nil }
                return OutlineItem(level: level, text: text, n: n)
            }

        case "background":
            if let css = body["color"] as? String, let color = NSColor.fromCSS(css) {
                workspace.editorBackground = color
            }

        case "currentHeading":
            if let tab = tab, let n = (body["n"] as? NSNumber)?.intValue, tab.currentHeading != n {
                tab.currentHeading = n
            }

        case "stats":
            if let tab = tab {
                tab.wordCount = (body["words"] as? NSNumber)?.intValue ?? 0
                tab.charCount = (body["chars"] as? NSNumber)?.intValue ?? 0
            }

        case "saveImage":
            guard let tab = tab,
                  let id = (body["id"] as? NSNumber)?.intValue,
                  let ext = body["ext"] as? String,
                  let data = body["data"] as? String else { return }
            let path = workspace.saveImage(for: tab, ext: ext, base64: data)
            var args: [String: Any] = ["id": id]
            if let path = path {
                args["path"] = path
            } else {
                args["path"] = NSNull()
            }
            call("Editor.imageSaved(id, path)", args: args)

        case "openLink":
            if let url = body["url"] as? String {
                workspace.openLink(url, from: tab)
            }

        default:
            break
        }
    }

    private func handleReady() {
        isReady = true
        if let tab = tab {
            let options = Workspace.shared.editorOptions(for: tab)
            webView.callAsyncJavaScript(
                "Editor.load(md, opts)",
                arguments: ["md": tab.markdown, "opts": options],
                in: nil,
                in: .page
            ) { result in
                if case .failure(let error) = result {
                    NSLog("MarkdownPad 初始化文档失败: %@", String(describing: error))
                }
            }
        }
        let queued = pending
        pending.removeAll()
        queued.forEach { $0() }
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        // 只允许初始加载；页面内的任何跳转一律交给系统（或应用内标签）处理。
        if navigationAction.navigationType == .other {
            decisionHandler(.allow)
            return
        }
        if let url = navigationAction.request.url {
            Workspace.shared.openLink(url.absoluteString, from: tab)
        }
        decisionHandler(.cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // Web 进程崩溃：重新加载页面，ready 后会用 tab.markdown 恢复内容。
        loadPage()
    }
}


extension NSColor {
    /// 解析 "rgb(r, g, b)" / "rgba(r, g, b, a)"。
    static func fromCSS(_ css: String) -> NSColor? {
        let nums = css.split(whereSeparator: { !"0123456789.".contains($0) }).compactMap { Double($0) }
        guard nums.count >= 3 else { return nil }
        let a = nums.count >= 4 ? nums[3] : 1
        return NSColor(srgbRed: nums[0] / 255, green: nums[1] / 255, blue: nums[2] / 255, alpha: a)
    }
}
