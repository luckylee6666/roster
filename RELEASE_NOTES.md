Cross-platform desktop app: macOS (Apple Silicon / Intel) + Windows (x64 / ARM64)
跨平台桌面版：macOS (Apple Silicon / Intel) + Windows (x64 / ARM64)

## What's new in v1.12.0 / 本版更新

### English

- **Sidebar & tab-bar shortcuts:** One-click side-by-side split from running project rows or `⌘/Alt/Ctrl + click` on chips/tabs; clickable waiting counter + `⌘J` (`Ctrl+Shift+J`) attention jump; inline CLI quick-launch pills in the left sidebar project context menu; `⌘K` search with `↑/↓` + `Enter` launching unopened projects; middle-click close on chips/tabs, full top-tab context menu, batch close per project, and `⌘B` / `⌘[` / `⌘]` shortcuts.
- **Full-workspace theming & crisp cursors:** Switching themes now styles the entire window (top bar, left sidebar, Projects view, right file/session rail, menus, dialogs, and native title-bar light/dark appearance). Restored the native OS pointer on image themes with a subtle companion halo and added high-contrast SVG I-beam cursors in terminals.
- **New curated themes & backgrounds:** Upgraded Classic Dark with a full 16-color ANSI palette; added 5 built-in themes (**Tokyo Night**, **Mocha Latte**, **Everforest**, **Obsidian**, and light **Warm Paper**) with unified 128px fluid-silk menu icons; pre-installed 2 distraction-free background themes (**Aurora Silk** and **Misty Pine**) also available in the DIY editor.

### 中文

- **侧栏与顶部标签快捷操作**：支持运行中项目行右键一键并排分屏及 `⌘/Alt/Ctrl + 点击` 芯片/标签拉入分屏；「N 待处理」可点击或按 `⌘J`（Win/Linux `Ctrl+Shift+J`）轮跳下一个待处理终端；左栏分组项目右键顶部直选已装 CLI；`⌘K` 支持 `↑/↓` 跨运行中与未运行项目选行回车直开；补齐中键关闭、顶部标签右键菜单、按项目批量关闭以及 `⌘B` / `⌘[` / `⌘]` 快捷键。
- **全工作台联动换肤与鼠标清晰度优化**：切换主题同步覆盖顶栏、左栏、项目总览、右栏文件树/会话条、弹窗、右键菜单与系统标题栏明暗；图片主题不再隐藏系统原生鼠标，终端内配备零延迟高对比 SVG I-beam 光标。
- **全新内置主题与无人物背景**：升级默认深色 16 色 ANSI 调色板，新增 5 套主力内置主题（**东京夜色**、**摩卡奶咖**、**暮林苔绿**、**黑曜微光**、浅色 **素笺暖白**）与 7 套统一流光图标，新增 **极光流影**、**松岚暮雾** 两套左暗右景无人物预装背景并接入 DIY 面板。

## Phone remote / 手机远程

1. In Roster, click「手机远程」at the bottom of the left sidebar and choose「保持连接，收起面板」/ 在 Roster 左栏底部点「手机远程」，选「保持连接，收起面板」
2. Scan the QR code with the phone — same Wi-Fi uses the LAN code, away from home use the Tailscale code / 用手机扫码：同一 WiFi 扫「局域网」码，出门扫「Tailscale」码
3. If macOS asks whether Roster may accept incoming connections, choose Allow / macOS 问是否允许 Roster 接受传入连接时点「允许」

Security: LAN + PIN over plain HTTP, private-network and Tailscale peers only — use a trusted network or Tailscale. / 安全：局域网 + PIN、明文 HTTP，只接受私网与 Tailscale 来源，请在可信网络或 Tailscale 下使用。

## Android app / 安卓 App

The existing Android shell app (`Roster-Remote_*_android.apk` from earlier releases, source in `mobile-android/`, package `com.lucky.roster.remote`) remains directly compatible because the UI is served by desktop Roster — no APK reinstall is needed. / 既有安卓外壳 App（源码在 `mobile-android/`，包名 `com.lucky.roster.remote`）直接兼容，手机端界面由电脑上的 Roster 提供，升级桌面版即可，无需重装 APK。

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
