import SwiftUI
import AppKit
import UniformTypeIdentifiers

/// 导入的 Typora 主题（CSS 文件及其同名资源文件夹被复制到应用支持目录）。
struct CustomTheme: Identifiable, Codable, Hashable {
    let id: String
    var name: String
    var file: String   // 相对于 Themes/<id>/ 的 CSS 文件名
}

extension Workspace {
    static var themesDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return base.appendingPathComponent("MarkdownPad/Themes", isDirectory: true)
    }

    var activeCustom: CustomTheme? {
        guard let id = activeCustomID else { return nil }
        return customThemes.first { $0.id == id }
    }

    var themeDisplayName: String {
        if theme == .custom { return activeCustom?.name ?? "自定义主题" }
        return theme.title
    }

    /// 导入主题时窗口明暗跟随主题背景色的亮度。
    var effectiveColorScheme: ColorScheme? {
        if theme == .custom {
            guard let c = editorBackground?.usingColorSpace(.sRGB) else { return nil }
            let lum = 0.299 * c.redComponent + 0.587 * c.greenComponent + 0.114 * c.blueComponent
            return lum < 0.5 ? .dark : .light
        }
        return theme.colorScheme
    }

    /// 当前自定义主题的 CSS 文本与资源基地址（用于改写 url(...) / @import）。
    func activeCustomCSS() -> (css: String, base: String)? {
        guard let t = activeCustom else { return nil }
        let dir = Self.themesDirectory.appendingPathComponent(t.id, isDirectory: true)
        let file = dir.appendingPathComponent(t.file)
        guard let css = try? String(contentsOf: file, encoding: .utf8) else { return nil }
        var base = dir.absoluteString
        if !base.hasSuffix("/") { base += "/" }
        return (css, base)
    }

    func selectCustomTheme(_ id: String) {
        activeCustomID = id
        if theme != .custom { theme = .custom } else { pushOptions() }
    }

    func importThemeDialog() {
        let panel = NSOpenPanel()
        panel.title = "导入 Typora 主题"
        panel.message = "选择 Typora 主题的 .css 文件（同名资源文件夹会一并复制）。Typora 主题目录通常在 ~/Library/Application Support/abnerworks.Typora/themes"
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/abnerworks.Typora/themes")
        if let css = UTType(filenameExtension: "css") { panel.allowedContentTypes = [css] }
        guard panel.runModal() == .OK else { return }
        var last: String?
        for url in panel.urls { if let t = installTheme(url) { last = t.id } }
        if let id = last { selectCustomTheme(id) }
    }

    @discardableResult
    func installTheme(_ src: URL) -> CustomTheme? {
        guard src.pathExtension.lowercased() == "css" else { return nil }
        let base = src.deletingPathExtension().lastPathComponent
        let slug = String(base.map { $0.isLetter || $0.isNumber ? $0 : "-" })
        let id = slug.isEmpty ? UUID().uuidString : slug
        let fm = FileManager.default
        let dir = Self.themesDirectory.appendingPathComponent(id, isDirectory: true)
        do {
            try? fm.removeItem(at: dir)
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
            try fm.copyItem(at: src, to: dir.appendingPathComponent(src.lastPathComponent))
            // Typora 主题的字体 / 图片通常放在与 CSS 同名的文件夹里
            let sibling = src.deletingLastPathComponent().appendingPathComponent(base, isDirectory: true)
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: sibling.path, isDirectory: &isDir), isDir.boolValue {
                try? fm.copyItem(at: sibling, to: dir.appendingPathComponent(base, isDirectory: true))
            }
        } catch {
            showError("导入主题失败", detail: error.localizedDescription)
            return nil
        }
        let theme = CustomTheme(id: id, name: base, file: src.lastPathComponent)
        if let idx = customThemes.firstIndex(where: { $0.id == id }) {
            customThemes[idx] = theme
        } else {
            customThemes.append(theme)
        }
        return theme
    }

    func deleteCustomTheme(_ t: CustomTheme) {
        try? FileManager.default.removeItem(at: Self.themesDirectory.appendingPathComponent(t.id, isDirectory: true))
        customThemes.removeAll { $0.id == t.id }
        if activeCustomID == t.id {
            activeCustomID = nil
            if theme == .custom { theme = .auto }
        }
    }
}
