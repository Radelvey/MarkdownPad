import SwiftUI

/// 编辑器主题，rawValue 与 Web 端 `data-theme` 一一对应。`custom` 表示导入的 Typora 主题。
enum EditorTheme: String, CaseIterable, Identifiable {
    case auto, github, newsprint, sepia, green, mist, solarized, eink
    case night, solarizedDark = "solarized-dark", nord, dracula, gruvbox, amber
    case custom

    var id: String { rawValue }

    static let lightThemes: [EditorTheme] = [.github, .newsprint, .sepia, .green, .mist, .solarized, .eink]
    static let darkThemes: [EditorTheme] = [.night, .solarizedDark, .nord, .dracula, .gruvbox, .amber]

    var title: String {
        switch self {
        case .auto: return "跟随系统"
        case .github: return "GitHub"
        case .newsprint: return "Newsprint 报纸"
        case .sepia: return "护眼 · 羊皮纸"
        case .green: return "护眼 · 豆沙绿"
        case .mist: return "护眼 · 雾蓝"
        case .solarized: return "Solarized 浅色"
        case .eink: return "墨水屏"
        case .night: return "夜间 Night"
        case .solarizedDark: return "Solarized 深色"
        case .nord: return "Nord"
        case .dracula: return "Dracula"
        case .gruvbox: return "Gruvbox"
        case .amber: return "低蓝光 · 琥珀夜间"
        case .custom: return "自定义主题"
        }
    }

    /// 窗口外观：固定亮色 / 暗色主题时强制，跟随系统（和导入主题）时返回 nil。
    var colorScheme: ColorScheme? {
        switch self {
        case .auto, .custom: return nil
        case .night, .solarizedDark, .nord, .dracula, .gruvbox, .amber: return .dark
        default: return .light
        }
    }
}

enum EditorMode: String, CaseIterable, Identifiable {
    case wysiwyg, source, split

    var id: String { rawValue }

    var title: String {
        switch self {
        case .wysiwyg: return "所见即所得"
        case .source: return "源码"
        case .split: return "分屏"
        }
    }
}

enum FontChoice: String, CaseIterable, Identifiable {
    case system, serif, mono

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: return "系统无衬线（苹方）"
        case .serif: return "衬线（宋体 / Georgia）"
        case .mono: return "等宽"
        }
    }

    /// 传给 Web 端的 CSS font-family；空字符串表示使用默认值。
    var css: String {
        switch self {
        case .system: return ""
        case .serif: return "Georgia, \"Songti SC\", \"STSong\", serif"
        case .mono: return "ui-monospace, \"SF Mono\", Menlo, \"PingFang SC\", monospace"
        }
    }
}

enum SidebarTab: String {
    case files, outline, search
}

struct OutlineItem: Identifiable, Hashable {
    let level: Int
    let text: String
    /// 标题在文档中的序号（从 0 开始），用于滚动定位。
    let n: Int

    var id: Int { n }
}
