---
title: MarkdownPad 欢迎文档
---

# 欢迎使用 MarkdownPad

这是一个仿 **Typora** 的 Markdown 编辑器：点击任意段落即可编辑它的源码，离开后立即渲染。

## 基本格式

支持 **粗体**、*斜体*、~~删除线~~、`行内代码` 和 [链接](https://www.apple.com)（⌘+点击打开）。

> 引用块：按 Enter 连续两次可以退出引用。

- [x] 任务列表可以直接点击勾选
- [ ] 回车自动续写列表
  - 按 Tab 缩进，Shift+Tab 取消缩进

1. 有序列表
2. 自动编号

## 代码高亮

```swift
struct Greeting: View {
    var body: some View { Text("你好，Markdown") }
}
```

## 公式

行内公式 $E = mc^2$，块公式：

$$
\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

## 表格

在表格里按 Tab 跳到下一格，Enter 新增一行，离开时自动对齐。

| 功能 | 快捷键 | 说明 |
| ---- | ------ | ---- |
| 加粗 | ⌘B | 包裹选中文字 |
| 源码模式 | ⌘/ | 整篇切换 |

## Mermaid 图表

```mermaid
graph LR
  A[写作] --> B[预览] --> C[导出]
```

## 图片

直接粘贴或拖入图片，会保存到文档旁的 `assets/` 文件夹并插入相对路径引用。
