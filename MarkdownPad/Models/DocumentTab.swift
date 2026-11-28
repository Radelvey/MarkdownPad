import Foundation
import Combine

/// 一个打开的文档（一个标签页）。每个标签持有自己的 WKWebView，因此撤销历史和滚动位置互不影响。
final class DocumentTab: ObservableObject, Identifiable {
    let id = UUID()

    @Published var url: URL?
    @Published var isDirty = false
    @Published var outline: [OutlineItem] = []
    @Published var wordCount = 0
    @Published var charCount = 0
    /// 当前滚动位置所在的标题序号（-1 表示第一个标题之前）。
    @Published var currentHeading = -1

    /// 最近一次从编辑器同步过来的完整 Markdown（不发布，避免每次按键刷新 SwiftUI）。
    var markdown: String
    /// 磁盘上的内容（已统一为 \n 换行）。
    var savedMarkdown: String
    var usesCRLF = false
    var modDate: Date?
    var autosaveWork: DispatchWorkItem?

    let controller: EditorController

    init(url: URL?, markdown: String) {
        self.url = url
        self.markdown = markdown
        self.savedMarkdown = markdown
        self.controller = EditorController()
        self.controller.tab = self
    }

    var title: String {
        url?.lastPathComponent ?? "未命名"
    }

    func setDirty(_ value: Bool) {
        if isDirty != value { isDirty = value }
    }
}
