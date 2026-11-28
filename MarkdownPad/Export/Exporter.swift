import AppKit
import WebKit
import UniformTypeIdentifiers

/// 打印操作结束回调（NSPrintOperation 只支持 selector 形式的回调）。
private final class PrintCompletion: NSObject {
    var onDone: ((Bool) -> Void)?

    @objc func printOperationDidRun(_ operation: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        onDone?(success)
        PrintCompletion.retained.removeAll { $0 === self }
    }

    static var retained: [PrintCompletion] = []
}

enum Exporter {
    // MARK: - HTML

    static func exportHTML(tab: DocumentTab) {
        let baseName = tab.url?.deletingPathExtension().lastPathComponent ?? "未命名"
        tab.controller.evaluate("return await Editor.exportHTML(t)", args: ["t": baseName]) { value in
            guard let html = value as? String else {
                Workspace.shared.showError("导出失败", detail: "无法生成 HTML。")
                return
            }
            let panel = NSSavePanel()
            panel.allowedContentTypes = [.html]
            panel.nameFieldStringValue = baseName + ".html"
            panel.directoryURL = tab.url?.deletingLastPathComponent()
            guard panel.runModal() == .OK, let url = panel.url else { return }
            do {
                try html.write(to: url, atomically: true, encoding: .utf8)
                NSWorkspace.shared.activateFileViewerSelecting([url])
            } catch {
                Workspace.shared.showError("导出失败", detail: error.localizedDescription)
            }
        }
    }

    // MARK: - PDF

    static func exportPDF(tab: DocumentTab) {
        let baseName = tab.url?.deletingPathExtension().lastPathComponent ?? "未命名"
        let controller = tab.controller

        // 先让页面切到所见即所得并渲染完所有图表，再打印
        controller.evaluate("return await Editor.beginPrint()") { previous in
            let previousMode = (previous as? String) ?? "wysiwyg"
            let restore: () -> Void = {
                controller.call("Editor.endPrint(m)", args: ["m": previousMode])
            }

            let panel = NSSavePanel()
            panel.allowedContentTypes = [.pdf]
            panel.nameFieldStringValue = baseName + ".pdf"
            panel.directoryURL = tab.url?.deletingLastPathComponent()
            guard panel.runModal() == .OK, let url = panel.url else {
                restore()
                return
            }

            let info = NSPrintInfo()
            info.jobDisposition = .save
            info.dictionary().setObject(url, forKey: NSPrintInfo.AttributeKey.jobSavingURL.rawValue as NSString)
            info.paperSize = NSSize(width: 595, height: 842) // A4
            info.topMargin = 48
            info.bottomMargin = 48
            info.leftMargin = 48
            info.rightMargin = 48
            info.isHorizontallyCentered = false
            info.isVerticallyCentered = false

            let operation = controller.webView.printOperation(with: info)
            operation.showsPrintPanel = false
            operation.showsProgressPanel = true
            operation.jobTitle = baseName
            operation.view?.frame = NSRect(x: 0, y: 0, width: info.paperSize.width, height: info.paperSize.height)

            guard let window = controller.webView.window ?? NSApp.mainWindow ?? NSApp.windows.first else {
                restore()
                Workspace.shared.showError("导出失败", detail: "找不到可用于打印的窗口。")
                return
            }

            let completion = PrintCompletion()
            completion.onDone = { success in
                restore()
                if success {
                    NSWorkspace.shared.activateFileViewerSelecting([url])
                } else {
                    Workspace.shared.showError("导出 PDF 失败", detail: "打印操作没有成功完成。")
                }
            }
            PrintCompletion.retained.append(completion)
            operation.runModal(
                for: window,
                delegate: completion,
                didRun: #selector(PrintCompletion.printOperationDidRun(_:success:contextInfo:)),
                contextInfo: nil
            )
        }
    }

    // MARK: - Word (pandoc)

    static func exportDocx(tab: DocumentTab) {
        guard let pandoc = findPandoc() else {
            Workspace.shared.showError(
                "找不到 pandoc",
                detail: "导出 Word 需要 pandoc。\n请先安装：brew install pandoc\n（也可以先导出 HTML 或 PDF）"
            )
            return
        }
        let baseName = tab.url?.deletingPathExtension().lastPathComponent ?? "未命名"

        tab.controller.fetchMarkdown { md in
            let markdown = md ?? tab.markdown
            let panel = NSSavePanel()
            if let docx = UTType(filenameExtension: "docx") {
                panel.allowedContentTypes = [docx]
            }
            panel.nameFieldStringValue = baseName + ".docx"
            panel.directoryURL = tab.url?.deletingLastPathComponent()
            guard panel.runModal() == .OK, let outURL = panel.url else { return }

            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("markdownpad-\(UUID().uuidString).md")
            do {
                try markdown.write(to: tmp, atomically: true, encoding: .utf8)
            } catch {
                Workspace.shared.showError("导出失败", detail: error.localizedDescription)
                return
            }
            let resourcePath = tab.url?.deletingLastPathComponent().path ?? FileManager.default.currentDirectoryPath

            DispatchQueue.global(qos: .userInitiated).async {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: pandoc)
                process.arguments = [
                    "-f", "commonmark_x",
                    "-t", "docx",
                    "-o", outURL.path,
                    "--resource-path", resourcePath,
                    tmp.path
                ]
                let errPipe = Pipe()
                process.standardError = errPipe
                process.standardOutput = Pipe()
                var status: Int32 = -1
                var message = ""
                do {
                    try process.run()
                    let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
                    process.waitUntilExit()
                    status = process.terminationStatus
                    message = String(data: errData, encoding: .utf8) ?? ""
                } catch {
                    message = error.localizedDescription
                }
                try? FileManager.default.removeItem(at: tmp)
                DispatchQueue.main.async {
                    if status == 0 {
                        NSWorkspace.shared.activateFileViewerSelecting([outURL])
                    } else {
                        Workspace.shared.showError("导出 Word 失败", detail: message.isEmpty ? "pandoc 返回错误 \(status)" : message)
                    }
                }
            }
        }
    }

    private static func findPandoc() -> String? {
        let candidates = ["/opt/homebrew/bin/pandoc", "/usr/local/bin/pandoc", "/opt/local/bin/pandoc", "/usr/bin/pandoc"]
        for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
            return path
        }
        // 通过登录 shell 查找（GUI 应用的 PATH 里没有 Homebrew）
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/zsh")
        process.arguments = ["-l", "-c", "command -v pandoc"]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = Pipe()
        do {
            try process.run()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            let out = String(data: data, encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !out.isEmpty, FileManager.default.isExecutableFile(atPath: out) {
                return out
            }
        } catch {
            return nil
        }
        return nil
    }
}
