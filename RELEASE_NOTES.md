Cross-platform desktop app: macOS (Apple Silicon / Intel) + Windows (x64 / ARM64)
跨平台桌面版：macOS (Apple Silicon / Intel) + Windows (x64 / ARM64)

## What's new in v1.11.0 / 本版更新

### English

- **Unified dark CLI workbench:** Removed Conversation mode and phone chat control, making the full-screen dark CLI workspace the single main interface with a pinned **Projects** tab in the header.
- **Projects overview & sidebar integration:** Manage projects (create, edit, scan import, group, delete), view Git branches, and launch CLIs from one split button per project row (defaulting to the last-used CLI, with a dropdown for all installed CLIs). **Proxy** and **Phone remote** status buttons stay anchored at the bottom of the left sidebar, and all dialogs use a unified dark theme.
- **OpenCode v2 sessions & right-rail tools:** Added OpenCode v2 (`session_v2` / `session_message` / `session_part`) compatibility for listing, preview, size budgeting, handoff, and deletion, plus lightweight filtering, preview, and delete controls in the right session rail.
- **Terminal-only phone remote:** Simplified the mobile web UI to pure terminal mirroring with PIN auth and local touch scrollback.

### 中文

- **深色 CLI 主工作台一体化**：移除对话模式与手机遥控对话，取消旧浅色项目页与抽屉壳，顶栏固定「项目」一级标签，与运行中终端无缝平级切换。
- **项目、代理与手机远程全融合**：项目总览支持分组筛选、`⌘/Ctrl + K` 搜索、扫描导入、新建/编辑/删除及完整 Git 分支状态，每行收拢为单个「上次用的 CLI ▾」分体启动按钮；左栏置顶运行中终端，底部常驻带状态点的「代理」与「手机远程」入口；所有弹窗统一深色皮肤。
- **OpenCode v2 兼容与右栏会话补全**：兼容 OpenCode v2（`session_v2` / `session_message` / `session_part`）会话的列表、预览、体积估算（排除 git snapshot 元数据）、交接与级联删除；右栏会话区补齐筛选、预览与删除。
- **手机远程回归纯终端镜像**：精简为纯粹的终端实时镜像与按键输入，保留局域网/Tailscale 鉴权与本地触摸滚动。

## Phone remote / 手机远程

1. In Roster, click「手机远程」at the bottom of the left sidebar and choose「保持连接，收起面板」/ 在 Roster 左栏底部点「手机远程」，选「保持连接，收起面板」
2. Scan the QR code with the phone — same Wi-Fi uses the LAN code, away from home use the Tailscale code / 用手机扫码：同一 WiFi 扫「局域网」码，出门扫「Tailscale」码
3. If macOS asks whether Roster may accept incoming connections, choose Allow / macOS 问是否允许 Roster 接受传入连接时点「允许」

Security: LAN + PIN over plain HTTP, private-network and Tailscale peers only — use a trusted network or Tailscale. / 安全：局域网 + PIN、明文 HTTP，只接受私网与 Tailscale 来源，请在可信网络或 Tailscale 下使用。

## Android app / 安卓 App

`Roster-Remote_1.11.0_android.apk` is our own small Android shell for the phone remote (source in `mobile-android/`, package `com.lucky.roster.remote`). The UI comes from your computer, so updating the desktop app is what brings phone fixes; reinstalling the APK is optional. / `Roster-Remote_1.11.0_android.apk` 是我们自己的安卓外壳 App（源码在 `mobile-android/`，包名 `com.lucky.roster.remote`）。界面由电脑提供，手机端的修复靠更新电脑上的 Roster 生效，APK 不重装也行。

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
