import SwiftUI
import UniformTypeIdentifiers

struct MainView: View {
    @EnvironmentObject var ws: Workspace

    var body: some View {
        NavigationSplitView(columnVisibility: $ws.columnVisibility) {
            SidebarView()
                .navigationSplitViewColumnWidth(min: 200, ideal: 250, max: 420)
        } detail: {
            if let tab = ws.currentTab {
                EditorArea(tab: tab)
                    .id(tab.id)
            } else {
                Text("没有打开的文档")
                    .foregroundStyle(.secondary)
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                ChromeControls()
            }
        }
        .toolbar(ws.autoHideChrome ? .hidden : .automatic, for: .windowToolbar)
        .background(WindowConfigurator(background: ws.editorBackground, hideTitle: ws.autoHideChrome))
        .overlay {
            if ws.showQuickOpen {
                QuickOpenView()
            }
        }
        .onDrop(of: [UTType.fileURL], isTargeted: nil) { providers in
            Workspace.handleDrop(providers)
        }
    }
}

/// 当前标签页的编辑区：标签栏 + 编辑器 + 状态栏（可设为鼠标靠近边缘时才浮现）。
struct EditorArea: View {
    @ObservedObject var tab: DocumentTab
    @EnvironmentObject var ws: Workspace

    var body: some View {
        content
            .navigationTitle(tab.title + (tab.isDirty ? " — 已编辑" : ""))
    }

    @ViewBuilder
    private var content: some View {
        if ws.autoHideChrome {
            ZStack {
                EditorHost(controller: tab.controller)
                VStack(spacing: 0) {
                    if ws.chromeTop {
                        VStack(spacing: 0) {
                            TabBarView(showControls: true)
                            Divider()
                        }
                        .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
                        .transition(.move(edge: .top).combined(with: .opacity))
                    }
                    Spacer(minLength: 0)
                    if ws.chromeBottom {
                        VStack(spacing: 0) {
                            Divider()
                            StatusBarView(tab: tab)
                        }
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                }
            }
            .animation(.easeInOut(duration: 0.18), value: ws.chromeTop)
            .animation(.easeInOut(duration: 0.18), value: ws.chromeBottom)
        } else {
            VStack(spacing: 0) {
                TabBarView(showControls: false)
                Divider()
                EditorHost(controller: tab.controller)
                Divider()
                StatusBarView(tab: tab)
            }
        }
    }
}
