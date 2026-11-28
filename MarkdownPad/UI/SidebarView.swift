import SwiftUI

struct SidebarView: View {
    @EnvironmentObject var ws: Workspace

    var body: some View {
        VStack(spacing: 0) {
            Picker("", selection: $ws.sidebarTab) {
                Text("文件").tag(SidebarTab.files)
                Text("大纲").tag(SidebarTab.outline)
                Text("搜索").tag(SidebarTab.search)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(8)

            Divider()

            switch ws.sidebarTab {
            case .files:
                FileTreeView()
            case .search:
                SearchSidebarView(search: ws.search)
            case .outline:
                if let tab = ws.currentTab {
                    OutlineView(tab: tab)
                } else {
                    Spacer()
                }
            }
        }
    }
}

// MARK: - 文件树（可折叠，可拖入文件 / 文件夹，可关闭）

struct FileTreeView: View {
    @EnvironmentObject var ws: Workspace

    var body: some View {
        if let root = ws.rootFolder {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "folder.fill")
                        .foregroundStyle(.secondary)
                    Text(root.lastPathComponent)
                        .font(.headline)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                    Button {
                        ws.newFile(in: root)
                    } label: {
                        Image(systemName: "doc.badge.plus")
                    }
                    .buttonStyle(.borderless)
                    .help("在工作区根目录新建文件")
                    Button {
                        ws.refreshTree()
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .buttonStyle(.borderless)
                    .help("刷新文件列表")
                    Button {
                        ws.closeFolder()
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                    }
                    .buttonStyle(.borderless)
                    .help("关闭这个文件夹（下次启动不再自动打开）")
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)

                Divider()

                if ws.fileTree.isEmpty {
                    VStack {
                        Spacer()
                        Text("这个文件夹里没有 Markdown 文件")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                        Spacer()
                    }
                    .frame(maxWidth: .infinity)
                } else {
                    ScrollView {
                        LazyVStack(spacing: 1) {
                            ForEach(ws.visibleRows) { row in
                                FileRowView(row: row)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
        } else {
            VStack(spacing: 12) {
                Spacer()
                Image(systemName: "folder")
                    .font(.system(size: 34))
                    .foregroundStyle(.secondary)
                Text("打开或拖入一个文件夹，\n在这里浏览和管理 Markdown 文件")
                    .multilineTextAlignment(.center)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                Button("打开文件夹…") { ws.openFolderDialog() }
                Spacer()
            }
            .padding()
            .frame(maxWidth: .infinity)
        }
    }
}

struct FileRowView: View {
    @EnvironmentObject var ws: Workspace
    let row: Workspace.TreeRow
    @State private var hovering = false

    private var node: FileNode { row.node }
    private var expanded: Bool { ws.expandedFolders.contains(node.url.path) }
    private var isCurrent: Bool {
        guard let current = ws.currentTab?.url?.standardizedFileURL else { return false }
        return current == node.url.standardizedFileURL
    }

    var body: some View {
        HStack(spacing: 4) {
            Color.clear.frame(width: CGFloat(row.depth) * 14, height: 1)
            if node.isDirectory {
                Image(systemName: expanded ? "chevron.down" : "chevron.right")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(.secondary)
                    .frame(width: 12)
            } else {
                Color.clear.frame(width: 12, height: 1)
            }
            Image(systemName: node.isDirectory ? (expanded ? "folder.fill" : "folder") : "doc.text")
                .foregroundStyle(node.isDirectory ? Color.secondary : Color.accentColor)
                .frame(width: 16)
            Text(node.name)
                .lineLimit(1)
                .truncationMode(.middle)
                .fontWeight(isCurrent ? .semibold : .regular)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 4)
        .background(
            RoundedRectangle(cornerRadius: 5)
                .fill(isCurrent ? Color.accentColor.opacity(0.22) : (hovering ? Color.primary.opacity(0.08) : Color.clear))
        )
        .padding(.horizontal, 4)
        .contentShape(Rectangle())
        .onTapGesture {
            if node.isDirectory {
                ws.toggleFolder(node.url)
            } else {
                ws.open(url: node.url)
            }
        }
        .onHover { hovering = $0 }
        .contextMenu {
            if node.isDirectory {
                Button("在此新建文件…") { ws.newFile(in: node.url) }
            }
            Button("重命名…") { ws.rename(node) }
            Button("在 Finder 中显示") { ws.reveal(node.url) }
            Divider()
            Button("移到废纸篓…") { ws.moveToTrash(node) }
        }
    }
}

// MARK: - 大纲（悬浮高亮 + 当前所在标题高亮）

struct OutlineView: View {
    @ObservedObject var tab: DocumentTab

    var body: some View {
        if tab.outline.isEmpty {
            VStack {
                Spacer()
                Text("文档中还没有标题")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                Spacer()
            }
            .frame(maxWidth: .infinity)
        } else {
            ScrollView {
                LazyVStack(spacing: 1) {
                    ForEach(tab.outline) { item in
                        OutlineRow(tab: tab, item: item)
                    }
                }
                .padding(.vertical, 6)
            }
        }
    }
}

struct OutlineRow: View {
    @ObservedObject var tab: DocumentTab
    let item: OutlineItem
    @State private var hovering = false

    private var isCurrent: Bool { tab.currentHeading == item.n }

    var body: some View {
        HStack(spacing: 0) {
            Rectangle()
                .fill(isCurrent ? Color.accentColor : Color.clear)
                .frame(width: 3)
            Text(item.text.isEmpty ? "（空标题）" : item.text)
                .font(.system(size: item.level <= 2 ? 13 : 12, weight: item.level == 1 || isCurrent ? .semibold : .regular))
                .foregroundStyle(isCurrent ? Color.accentColor : Color.primary)
                .lineLimit(1)
                .truncationMode(.tail)
                .padding(.leading, 8 + CGFloat(max(item.level - 1, 0)) * 12)
                .padding(.vertical, 5)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(
            RoundedRectangle(cornerRadius: 5)
                .fill(isCurrent ? Color.accentColor.opacity(0.16) : (hovering ? Color.primary.opacity(0.09) : Color.clear))
        )
        .padding(.horizontal, 6)
        .contentShape(Rectangle())
        .onTapGesture {
            tab.currentHeading = item.n
            tab.controller.scrollToHeading(item.n)
        }
        .onHover { hovering = $0 }
    }
}


// MARK: - 全局搜索（⇧⌘F 聚焦输入框，↑↓ 选择结果，回车跳转，Esc 回到编辑器）

struct SearchSidebarView: View {
    @EnvironmentObject var ws: Workspace
    @ObservedObject var search: GlobalSearch
    @FocusState private var fieldFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("在工作区中搜索", text: $search.query)
                    .textFieldStyle(.plain)
                    .focused($fieldFocused)
                    .onSubmit { jumpToSelected() }
                    .onKeyPress(.downArrow) { search.move(1); return .handled }
                    .onKeyPress(.upArrow) { search.move(-1); return .handled }
                    .onKeyPress(.escape) {
                        fieldFocused = false
                        ws.currentController?.focusEditor()
                        return .handled
                    }
                if !search.query.isEmpty {
                    Button {
                        search.query = ""
                        fieldFocused = true
                    } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
                Toggle(isOn: $search.caseSensitive) {
                    Text("Aa").font(.system(size: 11, weight: .semibold))
                }
                .toggleStyle(.button)
                .controlSize(.small)
                .help("区分大小写")
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: 6).fill(Color.primary.opacity(0.07)))
            .padding(8)

            Divider()

            if search.query.isEmpty {
                placeholder("输入关键字，在工作区的所有 Markdown 文件中搜索")
            } else if search.results.isEmpty {
                placeholder(search.isSearching ? "搜索中…" : "没有找到结果")
            } else {
                HStack {
                    Text("\(search.totalHits) 处匹配，\(search.results.count) 个文件" + (search.truncated ? "（结果已截断）" : ""))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 1) {
                            ForEach(search.results) { file in
                                Text(file.relativePath + "  (\(file.hits.count))")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                    .truncationMode(.head)
                                    .padding(.horizontal, 10)
                                    .padding(.top, 8)
                                    .padding(.bottom, 2)
                                ForEach(file.hits) { hit in
                                    SearchHitRow(hit: hit, selected: search.selected == hit.id)
                                        .id(hit.id)
                                        .onTapGesture {
                                            search.selected = hit.id
                                            ws.openHit(hit)
                                        }
                                }
                            }
                        }
                        .padding(.bottom, 8)
                    }
                    .onChange(of: search.selected) { _, id in
                        if let id = id { proxy.scrollTo(id, anchor: nil) }
                    }
                }
            }
        }
        .onAppear { fieldFocused = true }
        .onChange(of: ws.searchFocusToken) { _, _ in fieldFocused = true }
    }

    private func jumpToSelected() {
        if let hit = search.selectedHit { ws.openHit(hit) }
    }

    private func placeholder(_ text: String) -> some View {
        VStack {
            Spacer()
            Text(text)
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding()
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }
}

struct SearchHitRow: View {
    let hit: SearchHit
    let selected: Bool
    @State private var hovering = false

    private var attributed: AttributedString {
        let chars = Array(hit.lineText)
        let start = max(0, hit.matchRange.lowerBound)
        let end = min(chars.count, hit.matchRange.upperBound)
        // 超长行只截取匹配前后一段
        let from = max(0, start - 24)
        let to = min(chars.count, end + 60)
        var s = AttributedString((from > 0 ? "…" : "") + String(chars[from..<to]))
        let prefix = from > 0 ? 1 : 0
        let sIdx = s.index(s.startIndex, offsetByCharacters: prefix + (start - from))
        let eIdx = s.index(sIdx, offsetByCharacters: max(0, min(end, to) - start))
        s[sIdx..<eIdx].font = .system(size: 12, weight: .bold)
        s[sIdx..<eIdx].foregroundColor = .accentColor
        return s
    }

    var body: some View {
        HStack(spacing: 6) {
            Text("\(hit.line + 1)")
                .font(.system(size: 10, design: .monospaced))
                .foregroundStyle(.secondary)
                .frame(width: 28, alignment: .trailing)
            Text(attributed)
                .font(.system(size: 12))
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(
            RoundedRectangle(cornerRadius: 5)
                .fill(selected ? Color.accentColor.opacity(0.22) : (hovering ? Color.primary.opacity(0.08) : Color.clear))
        )
        .padding(.horizontal, 4)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}
