import SwiftUI

/// 编辑模式 / 主题 / 专注 / 打字机 —— 既用在窗口工具栏，也用在"自动隐藏"时浮出的标签栏里。
/// 全部使用固定的紧凑尺寸（图标按钮 + 分段控件），不会因为宽度不够把文字挤出控件外。
struct ChromeControls: View {
    @EnvironmentObject var ws: Workspace

    var body: some View {
        HStack(spacing: 14) {
            Picker("编辑模式", selection: $ws.mode) {
                ForEach(EditorMode.allCases) { mode in
                    Text(mode.title).tag(mode)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .fixedSize()
            .help("切换 所见即所得 / 源码 / 分屏预览（⌘/ 在所见即所得与源码间切换）")

            HStack(spacing: 6) {
                Menu {
                    ThemeMenuContent(ws: ws)
                } label: {
                    Image(systemName: "paintpalette")
                        .frame(width: 28, height: 22)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .help("切换主题")

                IconToggle(isOn: $ws.focusMode, systemImage: "scope", help: "专注模式：只高亮当前段落")
                IconToggle(isOn: $ws.typewriterMode, systemImage: "text.aligncenter", help: "打字机模式：光标所在行始终保持在窗口中部")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 2)
    }
}

/// 图标开关：开启时有强调色底，四周留出间隙。
struct IconToggle: View {
    @Binding var isOn: Bool
    let systemImage: String
    let help: String

    var body: some View {
        Button {
            isOn.toggle()
        } label: {
            Image(systemName: systemImage)
                .foregroundStyle(isOn ? Color.accentColor : Color.primary)
                .frame(width: 28, height: 22)
                .background(
                    RoundedRectangle(cornerRadius: 5)
                        .fill(isOn ? Color.accentColor.opacity(0.18) : Color.clear)
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(help)
    }
}
