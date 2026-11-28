import SwiftUI

/// ⌘P 快速打开：模糊匹配工作区内的文件名 / 路径，也包含已打开的标签页。
struct QuickOpenView: View {
    @EnvironmentObject var ws: Workspace
    @State private var query = ""
    @State private var selection = 0
    @FocusState private var focused: Bool

    struct Item: Identifiable {
        let url: URL
        let name: String
        let rel: String
        let score: Int
        var id: URL { url }
    }

    private var items: [Item] {
        let root = ws.rootFolder?.standardizedFileURL.path
        // 并集：侧边栏文件树里有的文件一定能搜到；磁盘扫描补充树里没有的
        var urls = ws.allFileURLs().map { $0.standardizedFileURL }
        let known = Set(urls)
        for u in ws.quickFiles.map({ $0.standardizedFileURL }) where !known.contains(u) { urls.append(u) }
        let openURLs = ws.tabs.compactMap { $0.url?.standardizedFileURL }
        for u in openURLs where !urls.contains(u) { urls.append(u) }
        let q = query.trimmingCharacters(in: .whitespaces)
        var out: [Item] = []
        for u in urls {
            var rel = u.lastPathComponent
            if let root = root, u.path.hasPrefix(root + "/") { rel = String(u.path.dropFirst(root.count + 1)) }
            let bonus = openURLs.contains(u) ? 5 : 0
            if q.isEmpty {
                out.append(Item(url: u, name: u.lastPathComponent, rel: rel, score: bonus))
            } else if let s = Self.fuzzyAll(q, name: u.lastPathComponent, path: rel) {
                out.append(Item(url: u, name: u.lastPathComponent, rel: rel, score: s + bonus))
            }
        }
        out.sort { $0.score != $1.score ? $0.score > $1.score : $0.rel.localizedStandardCompare($1.rel) == .orderedAscending }
        return Array(out.prefix(60))
    }

    private static var pinyinCache: [String: (full: String, initials: String)] = [:]

    static func pinyinKeys(_ name: String) -> (full: String, initials: String) {
        if let c = pinyinCache[name] { return c }
        var full = ""
        var initials = ""
        for ch in name {
            let s = String(ch)
            if let lat = s.applyingTransform(.mandarinToLatin, reverse: false)?
                .applyingTransform(.stripDiacritics, reverse: false)?
                .replacingOccurrences(of: " ", with: ""),
               !lat.isEmpty, lat != s.lowercased() {
                full += lat.lowercased()
                initials += String(lat.prefix(1)).lowercased()
            } else {
                full += s.lowercased()
                initials += s.lowercased()
            }
        }
        let v = (full, initials)
        pinyinCache[name] = v
        return v
    }

    /// 多个以空格分隔的关键字必须全部命中。
    static func fuzzyAll(_ q: String, name: String, path: String) -> Int? {
        let tokens = q.split(whereSeparator: { $0 == " " || $0 == "\t" }).map(String.init)
        var total = 0
        for t in tokens {
            guard let s = fuzzy(t, name: name, path: path) else { return nil }
            total += s
        }
        return total
    }

    /// 子序列匹配打分；文件名上的命中权重高于路径。
    static func fuzzy(_ q: String, name: String, path: String) -> Int? {
        let ql = q.lowercased()
        func score(_ text: String, weight: Int, subsequence: Bool = true) -> Int? {
            let t = text.lowercased()
            if let r = t.range(of: ql) {
                let idx = t.distance(from: t.startIndex, to: r.lowerBound)
                return weight * 3 + (idx == 0 ? 40 : 0) - min(idx, 30)
            }
            if !subsequence { return nil }
            var ti = t.startIndex
            var total = 0
            var prevMatch = false
            for ch in ql {
                guard let f = t[ti...].firstIndex(of: ch) else { return nil }
                total += prevMatch && f == ti ? 3 : 1
                prevMatch = true
                ti = t.index(after: f)
            }
            return weight + total
        }
        var a = score(name, weight: 100)
        // 路径只做连续子串匹配：路径很长，做子序列匹配几乎任何 2~3 个字母都会命中，造成大量噪声
        let b = score(path, weight: 40, subsequence: false)
        if a == nil && b == nil {
            // 中文文件名：支持输入拼音 / 拼音首字母（中文输入法组词过程中输入框里就是拼音字母）
            let py = pinyinKeys(name)
            a = score(py.full, weight: 60) ?? score(py.initials, weight: 50)
        }
        switch (a, b) {
        case let (x?, y?): return max(x, y)
        case let (x?, nil): return x
        case let (nil, y?): return y
        default: return nil
        }
    }

    var body: some View {
        let list = items
        ZStack(alignment: .top) {
            Color.black.opacity(0.18)
                .ignoresSafeArea()
                .onTapGesture { close() }

            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("按文件名搜索并打开…", text: $query)
                        .textFieldStyle(.plain)
                        .font(.system(size: 16))
                        .focused($focused)
                        .onSubmit { open(list) }
                        .onKeyPress(.downArrow) { selection = min(selection + 1, max(list.count - 1, 0)); return .handled }
                        .onKeyPress(.upArrow) { selection = max(selection - 1, 0); return .handled }
                        .onKeyPress(.escape) { close(); return .handled }
                }
                .padding(12)
                Divider()
                if list.isEmpty {
                    Text(ws.rootFolder == nil && ws.tabs.allSatisfy { $0.url == nil } ? "打开一个文件夹后即可快速搜索其中的文件" : "没有匹配的文件")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .padding(20)
                } else {
                    ScrollViewReader { proxy in
                        ScrollView {
                            // 最多 60 行，用普通 VStack：LazyVStack 在结果快速变化时会漏渲染 / 显示过期行
                            VStack(spacing: 0) {
                                ForEach(Array(list.enumerated()), id: \.element.id) { idx, item in
                                    row(item, selected: idx == selection)
                                        .id(item.id)
                                        .onTapGesture { openItem(item) }
                                }
                            }
                            .padding(6)
                        }
                        .frame(height: min(CGFloat(list.count) * 32 + 14, 340))
                        .onChange(of: selection) { _, v in
                            if v < list.count { proxy.scrollTo(list[v].id, anchor: nil) }
                        }
                    }
                }
            }
            .frame(width: 560)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.primary.opacity(0.12)))
            .shadow(color: .black.opacity(0.3), radius: 24, y: 8)
            .padding(.top, 70)
        }
        .onAppear {
            selection = 0
            focused = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { focused = true }
        }
        .onChange(of: ws.quickOpenToken) { _, _ in focused = true }
        .onExitCommand { close() }
        .onChange(of: query) { _, _ in selection = 0 }
    }

    private func row(_ item: Item, selected: Bool) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "doc.text").foregroundStyle(Color.accentColor)
            Text(item.name).lineLimit(1)
            Text(item.rel == item.name ? "" : item.rel)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.head)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: 6).fill(selected ? Color.accentColor.opacity(0.25) : Color.clear))
        .contentShape(Rectangle())
    }

    private func open(_ list: [Item]) {
        guard selection < list.count else { return }
        openItem(list[selection])
    }

    private func openItem(_ item: Item) {
        ws.open(url: item.url)
        close()
    }

    private func close() {
        ws.showQuickOpen = false
        DispatchQueue.main.async { ws.currentController?.focusEditor() }
    }
}
