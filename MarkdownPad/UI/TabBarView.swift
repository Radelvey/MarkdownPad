import SwiftUI

struct TabBarView: View {
    @EnvironmentObject var ws: Workspace
    var showControls: Bool = false

    var body: some View {
        HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    ForEach(ws.tabs) { tab in
                        TabButton(tab: tab)
                    }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
            }
            Divider().frame(height: 18)
            Button {
                ws.newDocument()
            } label: {
                Image(systemName: "plus")
            }
            .buttonStyle(.borderless)
            .padding(.horizontal, 10)
            .help("新建标签页 (⌘N)")
            if showControls {
                Divider().frame(height: 18)
                ChromeControls()
                    .padding(.horizontal, 10)
            }
        }
        .frame(height: 32)
        .background(.bar)
    }
}

struct TabButton: View {
    @ObservedObject var tab: DocumentTab
    @EnvironmentObject var ws: Workspace
    @State private var hovering = false

    private var isCurrent: Bool { ws.currentID == tab.id }

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(tab.isDirty ? Color.orange : Color.clear)
                .frame(width: 7, height: 7)
            Text(tab.title)
                .font(.system(size: 12))
                .lineLimit(1)
                .frame(maxWidth: 180)
            Button {
                ws.close(tab)
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .bold))
            }
            .buttonStyle(.plain)
            .opacity(hovering || isCurrent ? 1 : 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(
            RoundedRectangle(cornerRadius: 6)
                .fill(isCurrent ? Color.accentColor.opacity(0.18) : (hovering ? Color.primary.opacity(0.07) : Color.clear))
        )
        .contentShape(Rectangle())
        .onTapGesture { ws.select(tab) }
        .onHover { hovering = $0 }
    }
}
