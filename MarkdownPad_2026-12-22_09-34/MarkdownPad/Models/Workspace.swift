import SwiftUI
import AppKit
import UniformTypeIdentifiers

/// 应用的全局状态：标签页、文件夹、设置、保存 / 打开逻辑。
final class Workspace: ObservableObject {
    static let shared = Workspace()

    // MARK: 文档状态
    @Published var tabs: [DocumentTab] = []
    @Published var currentID: UUID?
    @Published var rootFolder: URL?
    @Published var fileTree: [FileNode] = []
    @Published var sidebarTab: SidebarTab = .files
    @Published var columnVisibility: NavigationSplitViewVisibility = .all {
        didSet { defaults.set(columnVisibility != .detailOnly, forKey: "sidebarVisible") }
    }
    @Published var showQuickOpen = false
    @Published var quickOpenToken = 0
    /// ⌘P 使用的文件索引（每次打开面板时重新读磁盘）。
    @Published var quickFiles: [URL] = []
    /// 每次递增就让搜索框重新获得焦点（⇧⌘F）。
    @Published var searchFocusToken = 0
    let search = GlobalSearch()
    @Published var expandedFolders: Set<String> = []

    // 沉浸模式：工具栏 / 标签栏 / 状态栏平时隐藏，鼠标移到窗口顶部或底部时才显示
    /// 编辑区当前主题的背景色（由前端上报），用来让标题栏与编辑区浑然一体。
    @Published var editorBackground: NSColor?
    @Published var chromeTop = false
    @Published var chromeBottom = false
    private var chromeHideWork: DispatchWorkItem?
    private var mouseMonitor: Any?
    private var needsInitialExpand = false

    // MARK: 设置（持久化到 UserDefaults）
    /// 导入的 Typora 主题
    @Published var customThemes: [CustomTheme] = [] {
        didSet {
            if let data = try? JSONEncoder().encode(customThemes) { defaults.set(data, forKey: "customThemes") }
        }
    }
    @Published var activeCustomID: String? {
        didSet { defaults.set(activeCustomID, forKey: "activeCustomID") }
    }
    @Published var theme: EditorTheme {
        didSet { defaults.set(theme.rawValue, forKey: "theme"); pushOptions() }
    }
    @Published var mode: EditorMode {
        didSet { defaults.set(mode.rawValue, forKey: "mode"); pushOptions() }
    }
    @Published var focusMode: Bool {
        didSet { defaults.set(focusMode, forKey: "focusMode"); pushOptions() }
    }
    @Published var typewriterMode: Bool {
        didSet { defaults.set(typewriterMode, forKey: "typewriterMode"); pushOptions() }
    }
    /// 编辑区上方常驻的“文字样式”工具栏
    @Published var showFormatBar: Bool {
        didSet { defaults.set(showFormatBar, forKey: "showFormatBar"); pushOptions() }
    }
    @Published var fontSize: Double {
        didSet { defaults.set(fontSize, forKey: "fontSize"); pushOptions() }
    }
    /// 块内行距（line-height 倍数）与块间距（倍数，1 = 一个字号高）
    @Published var lineSpacing: Double {
        didSet { defaults.set(lineSpacing, forKey: "lineSpacing"); pushOptions() }
    }
    @Published var blockSpacing: Double {
        didSet { defaults.set(blockSpacing, forKey: "blockSpacing"); pushOptions() }
    }
    @Published var contentWidth: Double {
        didSet { defaults.set(contentWidth, forKey: "contentWidth"); pushOptions() }
    }
    @Published var fontChoice: FontChoice {
        didSet { defaults.set(fontChoice.rawValue, forKey: "fontChoice"); pushOptions() }
    }
    @Published var autosave: Bool {
        didSet { defaults.set(autosave, forKey: "autosave") }
    }
    @Published var autoHideChrome: Bool {
        didSet {
            defaults.set(autoHideChrome, forKey: "autoHideChrome")
            pushOptions()
            if !autoHideChrome {
                chromeTop = false
                chromeBottom = false
            }
        }
    }

    private let defaults = UserDefaults.standard

    static let openableExtensions = FileNode.markdownExtensions

    // MARK: - 初始化

    private init() {
        let d = UserDefaults.standard
        // 注意：这里只能读局部变量，不能在所有存储属性初始化完成前读取 self.theme / self.customThemes
        let savedTheme = EditorTheme(rawValue: d.string(forKey: "theme") ?? "") ?? .auto
        var savedCustoms: [CustomTheme] = []
        if let data = d.data(forKey: "customThemes"),
           let list = try? JSONDecoder().decode([CustomTheme].self, from: data) {
            savedCustoms = list
        }
        let savedActive = d.string(forKey: "activeCustomID")
        customThemes = savedCustoms
        activeCustomID = savedActive
        if savedTheme == .custom, !savedCustoms.contains(where: { $0.id == savedActive }) {
            theme = .auto
        } else {
            theme = savedTheme
        }
        mode = EditorMode(rawValue: d.string(forKey: "mode") ?? "") ?? .wysiwyg
        focusMode = d.bool(forKey: "focusMode")
        typewriterMode = d.bool(forKey: "typewriterMode")
        showFormatBar = d.object(forKey: "showFormatBar") == nil ? true : d.bool(forKey: "showFormatBar")
        let savedSize = d.double(forKey: "fontSize")
        fontSize = savedSize == 0 ? 17 : savedSize
        let savedLH = d.double(forKey: "lineSpacing")
        lineSpacing = savedLH == 0 ? 1.6 : savedLH
        blockSpacing = d.object(forKey: "blockSpacing") == nil ? 1.0 : d.double(forKey: "blockSpacing")
        let savedWidth = d.double(forKey: "contentWidth")
        contentWidth = savedWidth == 0 ? 860 : savedWidth
        fontChoice = FontChoice(rawValue: d.string(forKey: "fontChoice") ?? "") ?? .system
        autosave = d.object(forKey: "autosave") == nil ? true : d.bool(forKey: "autosave")
        autoHideChrome = d.bool(forKey: "autoHideChrome")
        // 记住侧边栏的显示状态，下次启动保持不变
        if d.object(forKey: "sidebarVisible") != nil, !d.bool(forKey: "sidebarVisible") {
            columnVisibility = .detailOnly
        }
        expandedFolders = Set(d.stringArray(forKey: "expandedFolders") ?? [])

        if let path = d.string(forKey: "lastFolder") {
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue {
                rootFolder = URL(fileURLWithPath: path, isDirectory: true)
                needsInitialExpand = expandedFolders.isEmpty
                refreshTree()
            }
        }

        newDocument()

        NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.checkExternalChanges()
            self?.refreshTree()
            self?.reloadFileIndex()
        }

        mouseMonitor = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged]) { [weak self] event in
            self?.handleMouse(event)
            return event
        }
    }

    // MARK: - 沉浸模式（鼠标靠近顶部 / 底部时显示界面）

    private func handleMouse(_ event: NSEvent) {
        guard autoHideChrome, let window = event.window else { return }
        window.acceptsMouseMovedEvents = true
        let y = event.locationInWindow.y
        let topEdge = window.contentLayoutRect.maxY
        setChrome(top: y > topEdge - 46, bottom: y < 34)
    }

    private func setChrome(top: Bool, bottom: Bool) {
        if top || bottom {
            chromeHideWork?.cancel()
            chromeHideWork = nil
            if chromeTop != top { chromeTop = top }
            if chromeBottom != bottom { chromeBottom = bottom }
        } else if chromeTop || chromeBottom {
            guard chromeHideWork == nil else { return }
            let work = DispatchWorkItem { [weak self] in
                self?.chromeTop = false
                self?.chromeBottom = false
                self?.chromeHideWork = nil
            }
            chromeHideWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: work)
        }
    }

    // MARK: - 文件树展开状态

    struct TreeRow: Identifiable {
        let node: FileNode
        let depth: Int
        var id: URL { node.url }
    }

    var visibleRows: [TreeRow] {
        var rows: [TreeRow] = []
        func walk(_ nodes: [FileNode], _ depth: Int) {
            for node in nodes {
                rows.append(TreeRow(node: node, depth: depth))
                if node.isDirectory, expandedFolders.contains(node.url.path), let kids = node.children {
                    walk(kids, depth + 1)
                }
            }
        }
        walk(fileTree, 0)
        return rows
    }

    func toggleFolder(_ url: URL) {
        if expandedFolders.contains(url.path) {
            expandedFolders.remove(url.path)
        } else {
            expandedFolders.insert(url.path)
        }
        defaults.set(Array(expandedFolders), forKey: "expandedFolders")
    }

    static func isOpenable(_ url: URL) -> Bool {
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue {
            return true
        }
        return openableExtensions.contains(url.pathExtension.lowercased())
    }

    /// 拖入文件 / 文件夹（用于 SwiftUI 的 onDrop）。
    static func handleDrop(_ providers: [NSItemProvider]) -> Bool {
        var accepted = false
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            accepted = true
            provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
                var url: URL?
                if let data = item as? Data {
                    url = URL(dataRepresentation: data, relativeTo: nil)
                } else if let u = item as? URL {
                    url = u
                }
                if let url = url, isOpenable(url) {
                    DispatchQueue.main.async { Workspace.shared.open(url: url) }
                }
            }
        }
        return accepted
    }

    // MARK: - 便捷访问

    var currentTab: DocumentTab? {
        tabs.first { $0.id == currentID }
    }

    var currentController: EditorController? {
        currentTab?.controller
    }

    /// 系统里安装的全部字体族，供“文字样式”面板选择
    static let installedFonts: [String] = NSFontManager.shared.availableFontFamilies

    func editorOptions(for tab: DocumentTab) -> [String: Any] {
        var opts: [String: Any] = [
            "theme": theme.rawValue,
            "mode": mode.rawValue,
            "focus": focusMode,
            "typewriter": typewriterMode,
            "fontSize": fontSize,
            "maxWidth": contentWidth,
            "lineSpacing": lineSpacing,
            "blockSpacing": blockSpacing,
            "fontFamily": fontChoice.css,
            "fontList": Workspace.installedFonts,
            "fmtbar": showFormatBar,
            "topInset": autoHideChrome ? 28 : 0,
            "baseDir": baseDirString(for: tab)
        ]
        if theme == .custom, let c = activeCustomCSS() {
            opts["customCss"] = c.css
            opts["customBase"] = c.base
        } else {
            opts["customCss"] = ""
            opts["customBase"] = ""
        }
        return opts
    }

    private func baseDirString(for tab: DocumentTab) -> String {
        guard let url = tab.url else { return "" }
        var s = url.deletingLastPathComponent().absoluteString
        if !s.hasSuffix("/") { s += "/" }
        return s
    }

    func pushOptions() {
        for tab in tabs {
            tab.controller.applyOptions(editorOptions(for: tab))
        }
    }

    // MARK: - 标签页

    @discardableResult
    func newDocument() -> DocumentTab {
        let tab = DocumentTab(url: nil, markdown: "")
        tabs.append(tab)
        currentID = tab.id
        return tab
    }

    func select(_ tab: DocumentTab) {
        currentID = tab.id
    }

    func selectNextTab(_ delta: Int) {
        guard tabs.count > 1, let idx = tabs.firstIndex(where: { $0.id == currentID }) else { return }
        let next = (idx + delta + tabs.count) % tabs.count
        currentID = tabs[next].id
    }

    func close(_ tab: DocumentTab) {
        if tab.isDirty {
            switch askSave(for: tab) {
            case .cancel:
                return
            case .save:
                if !saveNow(tab) { return }
            case .discard:
                break
            }
        }
        removeTab(tab)
    }

    func closeCurrent() {
        if let tab = currentTab { close(tab) }
    }

    private func removeTab(_ tab: DocumentTab) {
        tab.autosaveWork?.cancel()
        guard let idx = tabs.firstIndex(where: { $0.id == tab.id }) else { return }
        tabs.remove(at: idx)
        if tabs.isEmpty {
            newDocument()
        } else if currentID == tab.id {
            currentID = tabs[min(idx, tabs.count - 1)].id
        }
    }

    // MARK: - 快速打开 / 全局搜索

    /// 工作区内所有 Markdown 文件。
    func allFileURLs() -> [URL] {
        var out: [URL] = []
        func walk(_ nodes: [FileNode]) {
            for n in nodes {
                if n.isDirectory { walk(n.children ?? []) } else { out.append(n.url) }
            }
        }
        walk(fileTree)
        return out
    }

    func showGlobalSearch() {
        NSApp.keyWindow?.makeFirstResponder(nil)
        sidebarTab = .search
        columnVisibility = .all
        searchFocusToken += 1
        if !search.query.isEmpty { search.run() }   // 重新扫描磁盘，避免结果过期
    }

    func openQuickOpen() {
        // 先让 WKWebView 放弃第一响应者，否则输入框拿不到键盘焦点（表现为要再按一次 ⌘P）
        NSApp.keyWindow?.makeFirstResponder(nil)
        showQuickOpen = true
        quickOpenToken += 1
        reloadFileIndex()
    }

    func reloadFileIndex() {
        guard let root = rootFolder else { quickFiles = []; return }
        DispatchQueue.global(qos: .userInitiated).async {
            let files = FileNode.listFiles(in: root)
            DispatchQueue.main.async { [weak self = self] in
                guard let self = self, self.rootFolder == root else { return }
                self.quickFiles = files
            }
        }
    }

    /// 打开搜索结果并定位到匹配处。
    func openHit(_ hit: SearchHit) {
        open(url: hit.url)
        guard let tab = currentTab else { return }
        let q = search.query
        // 等标签页切换完成再定位；页面未就绪时 controller 会把调用排队
        DispatchQueue.main.async {
            tab.controller.reveal(line: hit.line, column: hit.column, length: hit.length, query: q)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { tab.controller.focusEditor() }
        }
    }

    // MARK: - 打开

    func open(url: URL) {
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) else { return }
        if isDir.boolValue {
            openFolder(url)
            return
        }
        let std = url.standardizedFileURL
        if let existing = tabs.first(where: { $0.url?.standardizedFileURL == std }) {
            currentID = existing.id
            return
        }
        guard let result = readFile(std) else { return }
        let tab = DocumentTab(url: std, markdown: result.text)
        tab.usesCRLF = result.crlf
        tab.modDate = modificationDate(of: std)

        // 如果只有一个空白的未命名标签，直接替换掉
        if tabs.count == 1, let only = tabs.first, only.url == nil, !only.isDirty, only.markdown.isEmpty {
            tabs = [tab]
        } else {
            tabs.append(tab)
        }
        currentID = tab.id
        NSDocumentController.shared.noteNewRecentDocumentURL(std)
    }

    func openFileDialog() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = true
        panel.canChooseFiles = true
        panel.message = "选择 Markdown 文件或文件夹"
        let types: [UTType] = ["md", "markdown", "mdown", "txt"].compactMap { UTType(filenameExtension: $0) }
        panel.allowedContentTypes = types + [.plainText]
        if panel.runModal() == .OK {
            panel.urls.forEach { open(url: $0) }
        }
    }

    func openFolderDialog() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.message = "选择要作为工作区的文件夹"
        if panel.runModal() == .OK, let url = panel.url {
            openFolder(url)
        }
    }

    func openFolder(_ url: URL) {
        rootFolder = url
        defaults.set(url.path, forKey: "lastFolder")
        expandedFolders = []
        needsInitialExpand = true
        sidebarTab = .files
        columnVisibility = .all
        refreshTree()
    }

    func closeFolder() {
        rootFolder = nil
        fileTree = []
        expandedFolders = []
        needsInitialExpand = false
        defaults.removeObject(forKey: "lastFolder")
        defaults.removeObject(forKey: "expandedFolders")
    }

    func refreshTree() {
        guard let root = rootFolder else {
            fileTree = []
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            var counter = 0
            let nodes = FileNode.scan(root, depth: 0, counter: &counter)
            DispatchQueue.main.async { [weak self = self] in
                guard let self = self, self.rootFolder == root else { return }
                self.fileTree = nodes
                if self.needsInitialExpand {
                    self.needsInitialExpand = false
                    self.expandedFolders = Set(nodes.filter { $0.isDirectory }.map { $0.url.path })
                    self.defaults.set(Array(self.expandedFolders), forKey: "expandedFolders")
                }
            }
        }
    }

    private func readFile(_ url: URL) -> (text: String, crlf: Bool)? {
        do {
            let raw: String
            if let utf8 = try? String(contentsOf: url, encoding: .utf8) {
                raw = utf8
            } else {
                var used = String.Encoding.utf8
                raw = try String(contentsOf: url, usedEncoding: &used)
            }
            let crlf = raw.contains("\r\n")
            let text = raw
                .replacingOccurrences(of: "\r\n", with: "\n")
                .replacingOccurrences(of: "\r", with: "\n")
            return (text, crlf)
        } catch {
            showError("无法打开文件", detail: "\(url.lastPathComponent)\n\(error.localizedDescription)")
            return nil
        }
    }

    private func modificationDate(of url: URL) -> Date? {
        let values = try? url.resourceValues(forKeys: [.contentModificationDateKey])
        return values?.contentModificationDate
    }

    // MARK: - 变更与自动保存

    func documentChanged(_ tab: DocumentTab, markdown: String) {
        tab.markdown = markdown
        tab.setDirty(markdown != tab.savedMarkdown)
        scheduleAutosave(tab)
    }

    private func scheduleAutosave(_ tab: DocumentTab) {
        tab.autosaveWork?.cancel()
        guard autosave, tab.url != nil, tab.isDirty else { return }
        let work = DispatchWorkItem { [weak self, weak tab] in
            guard let self = self, let tab = tab, let url = tab.url, tab.isDirty else { return }
            // 磁盘文件被外部修改过时不自动覆盖，留给手动保存时处理冲突
            if self.hasExternalConflict(tab) { return }
            _ = self.write(tab, to: url)
        }
        tab.autosaveWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: work)
    }

    private func hasExternalConflict(_ tab: DocumentTab) -> Bool {
        guard let url = tab.url, let known = tab.modDate, let disk = modificationDate(of: url) else { return false }
        return disk > known.addingTimeInterval(0.5)
    }

    func checkExternalChanges() {
        for tab in tabs {
            guard let url = tab.url, let known = tab.modDate, let disk = modificationDate(of: url) else { continue }
            guard disk > known.addingTimeInterval(0.5) else { continue }
            if !tab.isDirty, let result = readFile(url) {
                tab.markdown = result.text
                tab.savedMarkdown = result.text
                tab.usesCRLF = result.crlf
                tab.modDate = disk
                tab.controller.setMarkdown(result.text)
            }
        }
    }

    // MARK: - 保存

    func saveCurrent() {
        if let tab = currentTab { save(tab) }
    }

    func saveCurrentAs() {
        guard let tab = currentTab else { return }
        tab.controller.fetchMarkdown { [weak self] md in
            if let md = md { tab.markdown = md }
            _ = self?.saveAsNow(tab)
        }
    }

    func saveAll() {
        for tab in tabs where tab.isDirty {
            _ = saveNow(tab)
        }
    }

    func save(_ tab: DocumentTab) {
        tab.controller.fetchMarkdown { [weak self] md in
            if let md = md { tab.markdown = md }
            _ = self?.saveNow(tab)
        }
    }

    /// 同步保存（使用 tab.markdown 的最新同步值）。
    @discardableResult
    func saveNow(_ tab: DocumentTab) -> Bool {
        guard let url = tab.url else { return saveAsNow(tab) }
        // 手动保存直接覆盖，不再询问（误存了可在应用内撤销后重新保存）
        return write(tab, to: url)
    }

    @discardableResult
    private func saveAsNow(_ tab: DocumentTab) -> Bool {
        let panel = NSSavePanel()
        if let md = UTType(filenameExtension: "md") {
            panel.allowedContentTypes = [md]
        }
        panel.allowsOtherFileTypes = true
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = suggestedFileName(for: tab)
        if let dir = tab.url?.deletingLastPathComponent() ?? rootFolder {
            panel.directoryURL = dir
        }
        guard panel.runModal() == .OK, let url = panel.url else { return false }
        return write(tab, to: url)
    }

    private func suggestedFileName(for tab: DocumentTab) -> String {
        if let name = tab.url?.lastPathComponent { return name }
        for line in tab.markdown.split(separator: "\n", omittingEmptySubsequences: true).prefix(20) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("#") {
                let title = trimmed.drop(while: { $0 == "#" }).trimmingCharacters(in: .whitespaces)
                let cleaned = title.components(separatedBy: CharacterSet(charactersIn: "/:\\?*\"<>|")).joined()
                if !cleaned.isEmpty { return String(cleaned.prefix(60)) + ".md" }
            }
        }
        return "未命名.md"
    }

    private func write(_ tab: DocumentTab, to url: URL) -> Bool {
        var text = tab.markdown
        if tab.usesCRLF { text = text.replacingOccurrences(of: "\n", with: "\r\n") }
        do {
            // 符号链接指向的文件要写到真实路径上，否则原子写入会把链接替换成一个普通文件
            try text.write(to: url.resolvingSymlinksInPath(), atomically: true, encoding: .utf8)
        } catch {
            showError("保存失败", detail: "\(url.lastPathComponent)\n\(error.localizedDescription)")
            return false
        }
        tab.savedMarkdown = tab.markdown
        tab.modDate = modificationDate(of: url)
        tab.setDirty(false)
        let changedLocation = tab.url?.standardizedFileURL != url.standardizedFileURL
        if changedLocation {
            tab.url = url.standardizedFileURL
            tab.controller.applyOptions(["baseDir": baseDirString(for: tab)])
            NSDocumentController.shared.noteNewRecentDocumentURL(url)
            refreshTree()
        }
        return true
    }

    // MARK: - 退出 / 关闭确认

    private enum SaveChoice { case save, discard, cancel }

    private func askSave(for tab: DocumentTab) -> SaveChoice {
        let alert = NSAlert()
        alert.messageText = "要保存对“\(tab.title)”的更改吗？"
        alert.informativeText = "如果不保存，你的更改将会丢失。"
        alert.addButton(withTitle: "保存")
        alert.addButton(withTitle: "不保存")
        alert.addButton(withTitle: "取消")
        switch alert.runModal() {
        case .alertFirstButtonReturn: return .save
        case .alertSecondButtonReturn: return .discard
        default: return .cancel
        }
    }

    /// 点窗口左上角的关闭按钮时已经问过一次了，随后的退出流程不要再问第二遍
    var skipNextTerminateConfirm = false

    func confirmTerminate() -> Bool {
        if skipNextTerminateConfirm {
            skipNextTerminateConfirm = false
            return true
        }
        let dirty = tabs.filter { $0.isDirty }
        if dirty.isEmpty { return true }
        let alert = NSAlert()
        alert.messageText = dirty.count == 1
            ? "要保存对“\(dirty[0].title)”的更改吗？"
            : "有 \(dirty.count) 个文档尚未保存"
        alert.informativeText = "如果不保存，你的更改将会丢失。"
        alert.addButton(withTitle: dirty.count == 1 ? "保存" : "全部保存")
        alert.addButton(withTitle: "不保存")
        alert.addButton(withTitle: "取消")
        switch alert.runModal() {
        case .alertFirstButtonReturn:
            for tab in dirty where !saveNow(tab) { return false }
            return true
        case .alertSecondButtonReturn:
            return true
        default:
            return false
        }
    }

    // MARK: - 图片

    /// 把粘贴 / 拖入的图片保存到文档同级的 assets/ 目录，返回相对路径。
    func saveImage(for tab: DocumentTab, ext: String, base64: String) -> String? {
        if tab.url == nil {
            let alert = NSAlert()
            alert.messageText = "请先保存文档"
            alert.informativeText = "图片会保存在文档旁边的 assets 文件夹中，需要先为文档选择保存位置。"
            alert.addButton(withTitle: "保存…")
            alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn, saveAsNow(tab) else { return nil }
        }
        guard let docURL = tab.url, let data = Data(base64Encoded: base64) else { return nil }

        let dir = docURL.deletingLastPathComponent().appendingPathComponent("assets", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        } catch {
            showError("无法创建 assets 文件夹", detail: error.localizedDescription)
            return nil
        }

        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        let stamp = formatter.string(from: Date())
        let cleanExt = ext.lowercased().filter { $0.isLetter || $0.isNumber }
        let fileExt = cleanExt.isEmpty ? "png" : cleanExt

        var name = "image-\(stamp).\(fileExt)"
        var counter = 1
        while FileManager.default.fileExists(atPath: dir.appendingPathComponent(name).path) {
            name = "image-\(stamp)-\(counter).\(fileExt)"
            counter += 1
        }
        do {
            try data.write(to: dir.appendingPathComponent(name))
        } catch {
            showError("保存图片失败", detail: error.localizedDescription)
            return nil
        }
        return "assets/\(name)"
    }

    func insertImageFromDisk() {
        guard let tab = currentTab else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        panel.message = "选择要插入的图片（会复制到文档旁的 assets 文件夹）"
        guard panel.runModal() == .OK, let url = panel.url, let data = try? Data(contentsOf: url) else { return }
        guard let rel = saveImage(for: tab, ext: url.pathExtension, base64: data.base64EncodedString()) else { return }
        let alt = url.deletingPathExtension().lastPathComponent
        let encoded = rel.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? rel
        tab.controller.command("snippet", arg: "![\(alt)](\(encoded))")
    }

    // MARK: - 链接

    func openLink(_ href: String, from tab: DocumentTab?) {
        guard !href.isEmpty else { return }
        if let url = URL(string: href), let scheme = url.scheme, !scheme.isEmpty {
            if scheme == "file" {
                openLocal(url)
            } else if ["http", "https", "mailto", "tel"].contains(scheme.lowercased()) {
                NSWorkspace.shared.open(url)
            }
            return
        }
        guard let base = tab?.url?.deletingLastPathComponent() else { return }
        let pathPart = href.components(separatedBy: "#").first ?? href
        guard !pathPart.isEmpty else { return }
        let decoded = pathPart.removingPercentEncoding ?? pathPart
        let target = URL(fileURLWithPath: decoded, relativeTo: base).standardizedFileURL
        openLocal(target)
    }

    /// 点击文档里的本地链接时不能直接“运行”的文件类型：只在 Finder 中显示，避免一个链接就启动脚本 / 应用
    private static let riskyExtensions: Set<String> = [
        "app", "command", "tool", "sh", "zsh", "bash", "terminal", "workflow", "action", "scpt", "scptd",
        "applescript", "pkg", "mpkg", "dmg", "jar", "exe", "bat", "pl", "py", "rb", "webloc", "inetloc", "url"
    ]

    private func openLocal(_ url: URL) {
        let ext = url.pathExtension.lowercased()
        if Self.openableExtensions.contains(ext) {
            open(url: url)
        } else if Self.riskyExtensions.contains(ext) || FileManager.default.isExecutableFile(atPath: url.path) {
            NSWorkspace.shared.activateFileViewerSelecting([url])
        } else {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: - 文件树操作

    func newFile(in directory: URL?) {
        guard let dir = directory ?? rootFolder else { return }
        guard let name = promptForText(title: "新建文件", message: "文件名（默认 .md 扩展名）", defaultValue: "未命名.md") else { return }
        var fileName = name
        if URL(fileURLWithPath: name).pathExtension.isEmpty { fileName += ".md" }
        let url = dir.appendingPathComponent(fileName)
        if FileManager.default.fileExists(atPath: url.path) {
            showError("文件已存在", detail: fileName)
            return
        }
        do {
            try "".write(to: url, atomically: true, encoding: .utf8)
            refreshTree()
            open(url: url)
        } catch {
            showError("无法创建文件", detail: error.localizedDescription)
        }
    }

    func rename(_ node: FileNode) {
        guard let name = promptForText(title: "重命名", message: "新名称", defaultValue: node.name), name != node.name else { return }
        let dest = node.url.deletingLastPathComponent().appendingPathComponent(name)
        do {
            try FileManager.default.moveItem(at: node.url, to: dest)
            for tab in tabs {
                guard let u = tab.url?.standardizedFileURL else { continue }
                let old = node.url.standardizedFileURL
                if u == old {
                    tab.url = dest.standardizedFileURL
                    tab.controller.applyOptions(["baseDir": baseDirString(for: tab)])
                } else if node.isDirectory, u.path.hasPrefix(old.path + "/") {
                    let rest = String(u.path.dropFirst(old.path.count))
                    tab.url = URL(fileURLWithPath: dest.standardizedFileURL.path + rest)
                    tab.controller.applyOptions(["baseDir": baseDirString(for: tab)])
                }
            }
            refreshTree()
        } catch {
            showError("重命名失败", detail: error.localizedDescription)
        }
    }

    func moveToTrash(_ node: FileNode) {
        let alert = NSAlert()
        alert.messageText = "要把“\(node.name)”移到废纸篓吗？"
        alert.addButton(withTitle: "移到废纸篓")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do {
            try FileManager.default.trashItem(at: node.url, resultingItemURL: nil)
            let old = node.url.standardizedFileURL
            let affected = tabs.filter { tab in
                guard let u = tab.url?.standardizedFileURL else { return false }
                return u == old || u.path.hasPrefix(old.path + "/")
            }
            for tab in affected { removeTab(tab) }
            refreshTree()
        } catch {
            showError("无法移到废纸篓", detail: error.localizedDescription)
        }
    }

    func reveal(_ url: URL) {
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }

    // MARK: - 编辑器命令转发

    /// 当前是否正在某个原生文本框里输入（如侧边栏搜索框、⌘P 面板）
    private var textFieldHasFocus: Bool {
        NSApp.keyWindow?.firstResponder is NSTextView
    }

    func command(_ name: String, arg: String = "") {
        if textFieldHasFocus { return }
        currentController?.command(name, arg: arg)
    }

    func undo() {
        if textFieldHasFocus { _ = NSApp.sendAction(Selector(("undo:")), to: nil, from: nil); return }
        currentController?.undo()
    }
    func redo() {
        if textFieldHasFocus { _ = NSApp.sendAction(Selector(("redo:")), to: nil, from: nil); return }
        currentController?.redo()
    }

    // MARK: - 小工具

    func showError(_ message: String, detail: String) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = message
        alert.informativeText = detail
        alert.runModal()
    }

    private func promptForText(title: String, message: String, defaultValue: String) -> String? {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultValue
        alert.accessoryView = field
        alert.addButton(withTitle: "好")
        alert.addButton(withTitle: "取消")
        alert.window.initialFirstResponder = field
        guard alert.runModal() == .alertFirstButtonReturn else { return nil }
        let value = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        return value.isEmpty ? nil : value
    }
}
