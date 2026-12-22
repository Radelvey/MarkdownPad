import SwiftUI

/// 菜单栏命令。快捷键尽量与 Typora 保持一致。
struct AppCommands: Commands {
    @ObservedObject var ws: Workspace

    var body: some Commands {
        // ---- 文件 ----
        CommandGroup(replacing: .newItem) {
            Button("新建") { ws.newDocument() }
                .keyboardShortcut("n", modifiers: .command)
            Button("打开…") { ws.openFileDialog() }
                .keyboardShortcut("o", modifiers: .command)
            Button("打开文件夹…") { ws.openFolderDialog() }
                .keyboardShortcut("o", modifiers: [.command, .shift])
            Button("关闭文件夹") { ws.closeFolder() }
                .disabled(ws.rootFolder == nil)
        }

        CommandGroup(replacing: .saveItem) {
            Button("关闭标签页") { ws.closeCurrent() }
                .keyboardShortcut("w", modifiers: .command)
            Divider()
            Button("保存") { ws.saveCurrent() }
                .keyboardShortcut("s", modifiers: .command)
            Button("另存为…") { ws.saveCurrentAs() }
                .keyboardShortcut("s", modifiers: [.command, .shift])
            Button("全部保存") { ws.saveAll() }
                .keyboardShortcut("s", modifiers: [.command, .option])
            Divider()
            Menu("导出") {
                Button("PDF…") { if let t = ws.currentTab { Exporter.exportPDF(tab: t) } }
                Button("HTML…") { if let t = ws.currentTab { Exporter.exportHTML(tab: t) } }
                Button("Word (.docx，需要 pandoc)…") { if let t = ws.currentTab { Exporter.exportDocx(tab: t) } }
            }
        }

        // ---- 编辑 ----
        CommandGroup(replacing: .undoRedo) {
            Button("撤销") { ws.undo() }
                .keyboardShortcut("z", modifiers: .command)
            Button("重做") { ws.redo() }
                .keyboardShortcut("z", modifiers: [.command, .shift])
        }

        CommandGroup(replacing: .printItem) {
            Button("快速打开…") { ws.openQuickOpen() }
                .keyboardShortcut("p", modifiers: .command)
        }

        CommandGroup(after: .textEditing) {
            Divider()
            Button("在文件中搜索…") { ws.showGlobalSearch() }
                .keyboardShortcut("f", modifiers: [.command, .shift])
            Button("查找…") { ws.currentController?.showFind(replace: false) }
                .keyboardShortcut("f", modifiers: .command)
            Button("查找与替换…") { ws.currentController?.showFind(replace: true) }
                .keyboardShortcut("f", modifiers: [.command, .option])
            Button("查找下一个") { ws.currentController?.findNext(1) }
                .keyboardShortcut("g", modifiers: .command)
            Button("查找上一个") { ws.currentController?.findNext(-1) }
                .keyboardShortcut("g", modifiers: [.command, .shift])
        }

        // ---- 段落 ----
        CommandMenu("段落") {
            Button("正文") { ws.command("paragraph") }
                .keyboardShortcut("0", modifiers: .command)
            Divider()
            Button("一级标题") { ws.command("heading", arg: "1") }
                .keyboardShortcut("1", modifiers: .command)
            Button("二级标题") { ws.command("heading", arg: "2") }
                .keyboardShortcut("2", modifiers: .command)
            Button("三级标题") { ws.command("heading", arg: "3") }
                .keyboardShortcut("3", modifiers: .command)
            Button("四级标题") { ws.command("heading", arg: "4") }
                .keyboardShortcut("4", modifiers: .command)
            Button("五级标题") { ws.command("heading", arg: "5") }
                .keyboardShortcut("5", modifiers: .command)
            Button("六级标题") { ws.command("heading", arg: "6") }
                .keyboardShortcut("6", modifiers: .command)
            Divider()
            Button("引用") { ws.command("quote") }
                .keyboardShortcut("q", modifiers: [.command, .option])
            Button("有序列表") { ws.command("ol") }
                .keyboardShortcut("o", modifiers: [.command, .option])
            Button("无序列表") { ws.command("ul") }
                .keyboardShortcut("u", modifiers: [.command, .option])
            Button("任务列表") { ws.command("task") }
                .keyboardShortcut("x", modifiers: [.command, .option])
            Divider()
            Button("表格") { ws.command("table") }
                .keyboardShortcut("t", modifiers: .command)
            Button("代码块") { ws.command("codeBlock") }
                .keyboardShortcut("c", modifiers: [.command, .option])
            Button("公式块") { ws.command("mathBlock") }
                .keyboardShortcut("b", modifiers: [.command, .option])
            Button("Mermaid 图表") { ws.command("mermaid") }
            Button("水平分割线") { ws.command("hr") }
        }

        // ---- 格式 ----
        CommandMenu("格式") {
            Button("加粗") { ws.command("bold") }
                .keyboardShortcut("b", modifiers: .command)
            Button("斜体") { ws.command("italic") }
                .keyboardShortcut("i", modifiers: .command)
            Button("下划线") { ws.command("underline") }
                .keyboardShortcut("u", modifiers: .command)
            Button("删除线") { ws.command("strike") }
                .keyboardShortcut("x", modifiers: [.command, .shift])
            Button("行内代码") { ws.command("code") }
                .keyboardShortcut("e", modifiers: [.command, .option])
            Button(ws.showFormatBar ? "隐藏文字样式工具栏" : "显示文字样式工具栏") { ws.showFormatBar.toggle() }
                .keyboardShortcut("t", modifiers: [.command, .option])
            Button("行内公式") { ws.command("math") }
            Divider()
            Button("超链接") { ws.command("link") }
                .keyboardShortcut("k", modifiers: .command)
            Button("插入图片…") { ws.insertImageFromDisk() }
                .keyboardShortcut("i", modifiers: [.command, .control])
        }

        // ---- 视图 ----
        CommandGroup(after: .sidebar) {
            Button("切换源码模式") {
                ws.mode = (ws.mode == .wysiwyg) ? .source : .wysiwyg
            }
            .keyboardShortcut("/", modifiers: .command)
            Menu("编辑模式") {
                ForEach(EditorMode.allCases) { m in
                    Button(m.title) { ws.mode = m }
                }
            }
            Menu("主题") {
                ThemeMenuContent(ws: ws)
            }
            Button(ws.autoHideChrome ? "关闭自动隐藏工具栏" : "自动隐藏工具栏 / 标签栏") { ws.autoHideChrome.toggle() }
                .keyboardShortcut("h", modifiers: [.command, .control])
            Divider()
            Button(ws.focusMode ? "退出专注模式" : "专注模式") { ws.focusMode.toggle() }
                .keyboardShortcut("j", modifiers: [.command, .shift])
            Button(ws.typewriterMode ? "退出打字机模式" : "打字机模式") { ws.typewriterMode.toggle() }
                .keyboardShortcut("y", modifiers: [.command, .shift])
            Divider()
            Button("文件列表") { ws.sidebarTab = .files; ws.columnVisibility = .all }
                .keyboardShortcut("1", modifiers: [.command, .control])
            Button("搜索") { ws.showGlobalSearch() }
            Button("大纲") { ws.sidebarTab = .outline; ws.columnVisibility = .all }
                .keyboardShortcut("2", modifiers: [.command, .control])
            Divider()
            Button("放大字号") { ws.fontSize = min(ws.fontSize + 1, 32) }
                .keyboardShortcut("=", modifiers: .command)
            Button("缩小字号") { ws.fontSize = max(ws.fontSize - 1, 11) }
                .keyboardShortcut("-", modifiers: .command)
            Button("实际大小") { ws.fontSize = 17 }
                .keyboardShortcut("0", modifiers: [.command, .control])
        }

        // ---- 窗口：标签切换 ----
        CommandGroup(after: .windowArrangement) {
            Button("下一个标签页") { ws.selectNextTab(1) }
                .keyboardShortcut("]", modifiers: [.command, .shift])
            Button("上一个标签页") { ws.selectNextTab(-1) }
                .keyboardShortcut("[", modifiers: [.command, .shift])
        }
    }
}
