import Foundation

/// 侧边栏文件树节点。目录的 children 为数组，文件为 nil（SwiftUI List 据此判断是否可展开）。
final class FileNode: Identifiable {
    let url: URL
    let isDirectory: Bool
    var children: [FileNode]?

    var id: URL { url }
    var name: String { url.lastPathComponent }

    init(url: URL, isDirectory: Bool, children: [FileNode]?) {
        self.url = url
        self.isDirectory = isDirectory
        self.children = children
    }

    /// 平铺扫描工作区内所有 Markdown / 文本文件（给 ⌘P 和全局搜索用，每次实时读磁盘，不依赖文件树缓存）。
    static func listFiles(in root: URL, limit: Int = 50_000) -> [URL] {
        let fm = FileManager.default
        guard let en = fm.enumerator(
            at: root.resolvingSymlinksInPath(),
            includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsHiddenFiles, .skipsPackageDescendants]
        ) else { return [] }
        let skip: Set<String> = ["node_modules", ".git", ".build", "DerivedData", "Pods"]
        var out: [URL] = []
        for case let url as URL in en {
            let isDir = (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            if isDir {
                if skip.contains(url.lastPathComponent) { en.skipDescendants() }
                continue
            }
            if markdownExtensions.contains(url.pathExtension.lowercased()) {
                out.append(url)
                if out.count >= limit { break }
            }
        }
        return out
    }

    static let markdownExtensions: Set<String> = ["md", "markdown", "mdown", "mkd", "mkdn", "txt", "text"]
    private static let skippedDirectories: Set<String> = ["node_modules", ".git", "DerivedData", "Pods", ".build"]

    /// 递归扫描目录：只保留 Markdown / 文本文件以及包含它们的子目录。
    static func scan(_ dir: URL, depth: Int, counter: inout Int) -> [FileNode] {
        guard depth < 16, counter < 30000 else { return [] }
        let fm = FileManager.default
        guard let items = try? fm.contentsOfDirectory(
            at: dir,
            includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsHiddenFiles]
        ) else { return [] }

        let sorted = items.sorted {
            $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending
        }
        var dirs: [FileNode] = []
        var files: [FileNode] = []
        for url in sorted {
            let isDir = (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            if isDir {
                if skippedDirectories.contains(url.lastPathComponent) { continue }
                let kids = scan(url, depth: depth + 1, counter: &counter)
                if !kids.isEmpty {
                    dirs.append(FileNode(url: url, isDirectory: true, children: kids))
                }
            } else if markdownExtensions.contains(url.pathExtension.lowercased()) {
                counter += 1
                files.append(FileNode(url: url, isDirectory: false, children: nil))
            }
        }
        return dirs + files
    }
}
