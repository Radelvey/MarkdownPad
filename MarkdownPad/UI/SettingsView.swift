import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var ws: Workspace

    var body: some View {
        Form {
            LabeledContent("主题") {
                Menu(ws.themeDisplayName) {
                    ThemeMenuContent(ws: ws)
                }
                .menuStyle(.borderedButton)
                .fixedSize()
            }
            Picker("字体", selection: $ws.fontChoice) {
                ForEach(FontChoice.allCases) { Text($0.title).tag($0) }
            }
            HStack {
                Slider(value: $ws.fontSize, in: 12...28, step: 1) { Text("字号") }
                Text("\(Int(ws.fontSize)) pt").monospacedDigit().frame(width: 52, alignment: .trailing)
            }
            HStack {
                Slider(value: $ws.contentWidth, in: 600...1400, step: 20) { Text("版心宽度") }
                Text("\(Int(ws.contentWidth)) px").monospacedDigit().frame(width: 60, alignment: .trailing)
            }
            HStack {
                Slider(value: $ws.lineSpacing, in: 1.2...2.4, step: 0.05) { Text("块内行距") }
                Text(String(format: "%.2f", ws.lineSpacing)).monospacedDigit().frame(width: 52, alignment: .trailing)
            }
            HStack {
                Slider(value: $ws.blockSpacing, in: 0...2.0, step: 0.1) { Text("块间距") }
                Text(String(format: "%.1f", ws.blockSpacing)).monospacedDigit().frame(width: 52, alignment: .trailing)
            }
            Button("恢复默认间距") { ws.lineSpacing = 1.6; ws.blockSpacing = 1.0 }
            Toggle("自动保存（仅已保存过的文件，停止输入 1.5 秒后）", isOn: $ws.autosave)
        }
        .padding(20)
        .frame(width: 460)
    }
}
