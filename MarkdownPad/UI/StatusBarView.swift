import SwiftUI

struct StatusBarView: View {
    @ObservedObject var tab: DocumentTab

    var body: some View {
        HStack(spacing: 12) {
            Text("\(tab.wordCount) 字词")
            Text("\(tab.charCount) 字符")
            Spacer()
            Text(tab.url?.path ?? "尚未保存")
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
        .background(.bar)
    }
}
