import SwiftUI

/// 主题菜单内容：浅色护眼 / 深色 / 导入的 Typora 主题 / 导入与删除。工具栏、菜单栏、设置里共用。
struct ThemeMenuContent: View {
    @ObservedObject var ws: Workspace

    var body: some View {
        Button { ws.theme = .auto } label: { item("跟随系统", ws.theme == .auto) }
        Section("浅色 / 护眼") {
            ForEach(EditorTheme.lightThemes) { t in
                Button { ws.theme = t } label: { item(t.title, ws.theme == t) }
            }
        }
        Section("深色") {
            ForEach(EditorTheme.darkThemes) { t in
                Button { ws.theme = t } label: { item(t.title, ws.theme == t) }
            }
        }
        if !ws.customThemes.isEmpty {
            Section("导入的主题") {
                ForEach(ws.customThemes) { c in
                    Button { ws.selectCustomTheme(c.id) } label: {
                        item(c.name, ws.theme == .custom && ws.activeCustomID == c.id)
                    }
                }
            }
        }
        Divider()
        Button("导入 Typora 主题…") { ws.importThemeDialog() }
        if !ws.customThemes.isEmpty {
            Menu("删除导入的主题") {
                ForEach(ws.customThemes) { c in
                    Button("删除 “\(c.name)”") { ws.deleteCustomTheme(c) }
                }
            }
        }
    }

    @ViewBuilder
    private func item(_ title: String, _ selected: Bool) -> some View {
        if selected {
            Label(title, systemImage: "checkmark")
        } else {
            Text(title)
        }
    }
}
