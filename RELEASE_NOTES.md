Cross-platform desktop app: macOS (Apple Silicon / Intel) + Windows (x64 / ARM64)
跨平台桌面版：macOS (Apple Silicon / Intel) + Windows (x64 / ARM64)

## What's new in v1.10.0 / 本版更新

**English**

- **In-chat Git diff & line review notes.** Click changed files in the project context or turn-change report to inspect read-only, bounded unified diffs (toggleable with full-file preview), attach `path:line` review comments, and send them as structured revision instructions.
- **Mid-run follow-up queue & inline step summaries.** Keep typing and queueing follow-up messages while an assistant is working; queued items auto-dispatch only after a clean completion and pause safely on errors, stops, or approval prompts. Turn plans and activities collapse cleanly inline inside assistant bubbles, while the project sidebar shows live running, approval, and queue status badges.
- **One-click Chat ↔ Terminal continuity.** Jump from the conversation header straight into a matching or resumed Developer-mode terminal, or open a project terminal session directly in Conversation mode.
- **Leaner Developer mode.** Removed the rate-limit/subscription usage module (keeping Claude's local transcript context `%` badge on terminal tabs), legacy SSH server management (existing `servers.json` on disk is untouched), Excel export, the card restore-context modal, and the fixed three-pane "open a set" shortcut; Collaborate, Relax, and Entertainment modes remain intact.
- **Terminal text selection & tab-bar fixes.** Ordinary dragging now selects text even when a CLI enables mouse interaction (hold Option/Alt for CLI clicks/drags). Fixed macOS WKWebView scrollbar gutter squishing and rightmost active-tab branch/close-button clipping.
- **Validation scope.** Automated frontend (581/581), Rust (291 passed, 9 ignored), strict Clippy, `cargo fmt --check`, and headless Chromium terminal-selection checks passed. Native macOS WKWebView visual verification for the new conversation/tab-bar UI and Windows hardware interaction checks remain manual.

**中文**

- **对话内只读 Git Diff 与逐行审阅批注。** 点击「项目现场」或「本轮改动」文件即可查看统一改动对比（可一键切完整文件），点击任意代码行添加带精确行号的批注筹码，发送时自动汇总给助手。
- **运行中消息队列与气泡内联步骤。** 助手处理期间可继续输入并加入待发队列，仅在上一轮正常完成后自动接力发送，遇到报错、停止或待审批时安全暂停保留；执行步骤与动态收敛到助手气泡顶部可折叠摘要，左侧项目栏醒目展示处理中/待批准/待发胶囊。
- **对话与终端一键互跳。** 对话顶栏新增「终端继续」，开发终端工具栏与分屏头新增「对话打开」，按当前项目与会话 ID 无缝双向切换。
- **移除看用量并精简开发模式。** 整体移除限流/订阅用量查询模块（保留 Claude 终端标签本地上下文百分比），同时精简服务器管理（磁盘既有 `servers.json` 保留不动）、Excel 导出、卡片「恢复现场」弹窗与固定三窗「开一套」，完整保留「开协作」及轻松/娱乐伴生模式。
- **修复终端拖动选字与标签栏适配。** CLI 开启鼠标交互后仍可直接拖动选字（按住 Option/Alt 操作 CLI，滚轮不变）；修复 macOS WKWebView 下标签栏黑条压扁高度以及异步分支徽标撑宽后右侧按钮被裁切的问题。
- **验收范围。** 前端 581/581、Rust 291/291（9 ignored）、严格 Clippy、`cargo fmt --check` 及终端拖选无头 Chromium 行为回归均已通过；新对话交互与标签栏在原生 WKWebView 下的视觉点验及 Windows 实机交互仍需人工核对。

## Phone remote / 手机远程

1. In Roster, click「手机远程」(bottom of the conversation sidebar, or the Developer-mode header) and choose「保持连接，收起面板」/ 在 Roster 里点「手机远程」，选「保持连接，收起面板」
2. Scan the QR code with the phone — same Wi-Fi uses the LAN code, away from home use the Tailscale code / 用手机扫码：同一 WiFi 扫「局域网」码，出门扫「Tailscale」码
3. If macOS asks whether Roster may accept incoming connections, choose Allow / macOS 问是否允许 Roster 接受传入连接时点「允许」

Security: LAN + PIN over plain HTTP, private-network and Tailscale peers only — use a trusted network or Tailscale. / 安全：局域网 + PIN、明文 HTTP，只接受私网与 Tailscale 来源，请在可信网络或 Tailscale 下使用。

## Android app / 安卓 App

`Roster-Remote_1.10.0_android.apk` is our own small Android shell for the phone remote (source in `mobile-android/`, package `com.lucky.roster.remote`). The UI comes from your computer, so updating the desktop app is what brings phone fixes; reinstalling the APK is optional. / `Roster-Remote_1.10.0_android.apk` 是我们自己的安卓外壳 App（源码在 `mobile-android/`，包名 `com.lucky.roster.remote`）。界面由电脑提供，手机端的修复靠更新电脑上的 Roster 生效，APK 不重装也行。

1. Download the APK on the phone and allow installing from this source when asked / 手机下载 APK，按提示允许安装未知来源应用
2. It is signed with a debug key for sideloading, so the system may warn that the app is unrecognised — choose to install anyway / 用调试证书签名、供侧载安装，系统可能提示来源未知，选「仍然安装」
3. On HarmonyOS NEXT, install it through 卓易通; use the LAN address at home, and a native HarmonyOS Tailscale client (e.g. MeshArc) when away / 鸿蒙 NEXT 通过卓易通安装；在家用局域网地址，出门用鸿蒙原生 Tailscale 客户端（如 MeshArc）

## Upgrade / 升级

Quit the installed Roster before replacing it, then reopen to load the update. Roster Dev uses a separate data directory and can run alongside production. This release requires no data migration.
替换安装包前先退出当前正式版 Roster，安装后重新打开以加载更新。Roster Dev 使用独立数据目录，可与正式版并行。本版无需数据迁移。

## Install / 安装

**macOS** — ad-hoc signed, not notarized / adhoc 签名，未公证：

1. Choose `aarch64.dmg` for Apple M-series or `x64.dmg` for Intel, then drag the app into Applications / 苹果 M 系列选 `aarch64.dmg`，Intel 选 `x64.dmg`，打开后把应用拖入「应用程序」
2. If first launch is blocked: **System Settings → Privacy & Security → Open Anyway** / 首次打开被拦：**系统设置 → 隐私与安全性 → 仍要打开**

**Windows** — unsigned, SmartScreen may warn / 未签名，可能出现 SmartScreen 提示：

1. Download the `*-setup.exe` for your architecture and run it / 下载对应架构的 `*-setup.exe` 安装
2. On the SmartScreen prompt: **More info → Run anyway** / SmartScreen 提示：**更多信息 → 仍要运行**
3. Pick **x64** for Intel/AMD, **arm64** for Snapdragon/Surface-ARM / Intel/AMD 选 **x64**，骁龙/ARM Surface 选 **arm64**
