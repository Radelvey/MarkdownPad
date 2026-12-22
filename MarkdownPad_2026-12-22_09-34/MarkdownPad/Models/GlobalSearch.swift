import SwiftUI

struct SearchHit: Identifiable {
    let id = UUID()
    let url: URL
    let line: Int          // 0 起
    let column: Int        // UTF-16 偏移
    let length: Int        // UTF-16 长度
    let lineText: String   // 已去掉首尾空白的整行文本
    let matchRange: Range<Int>  // 在 lineText 中的 Character 偏移范围
}

struct SearchFileResult: Identifiable {
    let url: URL
    let relativePath: String
    var hits: [SearchHit]
    var id: URL { url }
}

/// 工作区全局搜索：在文件夹内所有 Markdown 文件（以及未保存的已打开标签页）里查找文本。
final class GlobalSearch: ObservableObject {
    @Published var query = "" { didSet { if query != oldValue { schedule() } } }
    @Published var caseSensitive = false { didSet { if caseSensitive != oldValue { schedule() } } }
    @Published private(set) var results: [SearchFileResult] = []
    @Published private(set) var isSearching = false
    @Published private(set) var truncated = false
    @Published var selected: UUID?

    private var generation = 0
    private var debounce: DispatchWorkItem?
    static let maxHits = 1000

    var totalHits: Int { results.reduce(0) { $0 + $1.hits.count } }
    var flatHits: [SearchHit] { results.flatMap { $0.hits } }

    func schedule() {
        debounce?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.run() }
        debounce = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    }

    func run() {
        generation += 1
        let gen = generation
        let q = query
        guard !q.isEmpty else {
            results = []
            truncated = false
            isSearching = false
            selected = nil
            return
        }
        let ws = Workspace.shared
        let root = ws.rootFolder
        let treeFiles = ws.allFileURLs()
        // 已打开标签页的内存内容优先（包含未保存的修改）
        var overrides: [URL: String] = [:]
        for tab in ws.tabs {
            if let u = tab.url { overrides[u.standardizedFileURL] = tab.markdown }
        }
        let unsaved = ws.tabs.filter { $0.url == nil && !$0.markdown.isEmpty }.map { $0.markdown }
        _ = unsaved
        let sensitive = caseSensitive
        isSearching = true

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var out: [SearchFileResult] = []
            var count = 0
            var cut = false
            // 实时扫描磁盘，不依赖侧边栏文件树缓存
            var targets = treeFiles.map { $0.standardizedFileURL }
            let seen = Set(targets)
            for u in (root.map { FileNode.listFiles(in: $0) } ?? []).map({ $0.standardizedFileURL }) where !seen.contains(u) { targets.append(u) }
            for u in overrides.keys where !targets.contains(u) { targets.append(u) }

            for url in targets {
                if gen != self?.generation { return }
                if count >= GlobalSearch.maxHits { cut = true; break }
                let text: String
                if let t = overrides[url] {
                    text = t
                } else {
                    guard let attrs = try? url.resourceValues(forKeys: [.fileSizeKey]),
                          (attrs.fileSize ?? 0) < 5_000_000 else { continue }
                    var raw: String
                    if let utf8 = try? String(contentsOf: url, encoding: .utf8) {
                        raw = utf8
                    } else {
                        var used = String.Encoding.utf8
                        guard let other = try? String(contentsOf: url, usedEncoding: &used) else { continue }
                        raw = other
                    }
                    text = raw.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
                }
                var hits: [SearchHit] = []
                var lineNo = 0
                text.enumerateLines { line, stop in
                    defer { lineNo += 1 }
                    var from = line.startIndex
                    var perLine = 0
                    while from < line.endIndex, perLine < 5,
                          let r = line.range(of: q, options: sensitive ? [] : [.caseInsensitive], range: from..<line.endIndex) {
                        let col = line.utf16.distance(from: line.startIndex, to: r.lowerBound)
                        let len = line.utf16.distance(from: r.lowerBound, to: r.upperBound)
                        // 去掉行首空白后在片段内的位置
                        let lead = line.prefix(while: { $0 == " " || $0 == "\t" }).count
                        let trimmed = String(line.dropFirst(lead))
                        let start = line.distance(from: line.startIndex, to: r.lowerBound) - lead
                        let end = line.distance(from: line.startIndex, to: r.upperBound) - lead
                        if start >= 0 {
                            hits.append(SearchHit(url: url, line: lineNo, column: col, length: len,
                                                  lineText: trimmed, matchRange: start..<end))
                        }
                        perLine += 1
                        from = r.upperBound
                        if count + hits.count >= GlobalSearch.maxHits { stop = true; break }
                    }
                }
                if !hits.isEmpty {
                    var rel = url.lastPathComponent
                    if let root = root, url.path.hasPrefix(root.standardizedFileURL.path + "/") {
                        rel = String(url.path.dropFirst(root.standardizedFileURL.path.count + 1))
                    }
                    out.append(SearchFileResult(url: url, relativePath: rel, hits: hits))
                    count += hits.count
                }
            }
            DispatchQueue.main.async {
                guard let self = self, gen == self.generation else { return }
                self.results = out
                self.truncated = cut
                self.isSearching = false
                if let sel = self.selected, self.flatHits.contains(where: { $0.id == sel }) { return }
                self.selected = self.flatHits.first?.id
            }
        }
    }

    /// 在结果中移动选中项。
    func move(_ delta: Int) {
        let all = flatHits
        guard !all.isEmpty else { return }
        let cur = all.firstIndex(where: { $0.id == selected }) ?? (delta > 0 ? -1 : all.count)
        let next = max(0, min(all.count - 1, cur + delta))
        selected = all[next].id
    }

    var selectedHit: SearchHit? { flatHits.first(where: { $0.id == selected }) }
}
