# Changelog

All notable changes to this project are documented here. 本项目的更新记录如下。

## v1.12.0

### English

- **Sidebar & tab-bar workflow shortcuts.** Right-click any running project row for one-click side-by-side splitting (up to 4 panes), or `⌘/Alt/Ctrl + click` a CLI chip or top tab to pull it beside the active terminal (with unsaved file-editor guards). Click the **N 待处理** badge or press `⌘J` (`Ctrl+Shift+J` on Windows/Linux) to cycle through waiting sessions. Right-click projects in the left sidebar group tree to launch any installed CLI directly. `⌘K` now opens the collapsed sidebar and supports `↑/↓` + `Enter` launching across both running and unopened projects. Added middle-click close on chips/tabs, a full top-tab context menu (add CLI, split/unsplit, open folder, copy path, close, close others), running-row **Open Folder** / **Close All**, and `⌘B` / `⌘[` / `⌘]` shortcuts (`Ctrl+Shift+B/[/]` on Windows/Linux).
- **Full-workspace theming & native cursor visibility.** Theme switching now skins the entire workbench cohesively—header, left sidebar, Projects overview, right file tree & session rail, file preview, dialogs, floating menus, and the native OS title bar (`light` / `dark`)—instead of only the center terminal canvas. Removed `cursor: none` on image themes so the native OS pointer always remains crisp, paired with a subtle tracking aura/badge and zero-latency high-contrast SVG I-beam cursors inside terminals.
- **Curated theme lineup & fluid icons.** Upgraded **Classic Dark** with a balanced 16-color ANSI palette and added 5 built-in themes (**Tokyo Night**, warm coffee-brown **Mocha Latte**, **Everforest**, ambient-glow **Obsidian**, and light **Warm Paper**), unified all 7 built-in menu icons in a liquid-silk aesthetic, and pre-installed 2 distraction-free background themes (**Aurora Silk** and **Misty Pine**) with calm left reading zones and DIY background options.

### 中文

- **侧栏与顶部标签 5 项快捷操作。** 运行中项目行右键支持一键「并排分屏（最多 4 路）」，`⌘/Alt/Ctrl + 点击` CLI 芯片或顶部标签可直接拉到侧边分屏（并带未保存文件编辑保护）；「N 待处理」改为可点击按钮并支持 `⌘J`（Win/Linux `Ctrl+Shift+J`）轮跳下一个待回复终端；左栏分组树右键菜单顶部新增已装 CLI 胶囊快选；`⌘K` 自动展开侧栏并支持 `↑/↓` 跨运行中与未运行项目选行回车直开；补齐运行中行「打开文件夹 / 关闭该项目全部」、芯片与标签中键关闭、顶部标签完整右键菜单以及 `⌘B` 折展侧栏、`⌘[` / `⌘]` 轮切终端（Win/Linux 为 `Ctrl+Shift+B/[/]`）。
- **全工作台联动换肤与鼠标清晰度优化。** 切换主题后同步换肤顶栏、左栏、项目总览、右栏文件树与会话条、文件预览、弹窗及各类浮层菜单，并同步系统原生标题栏明暗；移除图片主题隐藏系统指针的 `cursor: none`，改用系统原生指针叠加伴随光环，并为终端画布配备零延迟高对比黑边亮色 / 白边黑芯 SVG I-beam 光标。
- **内置高颜值主题套装与无人物背景。** 为「默认深色」补齐现代 16 色 ANSI 调色板，新增 5 套主力内置主题（**东京夜色**、咖啡棕 **摩卡奶咖**、**暮林苔绿**、极简流光 **黑曜微光**、浅色 **素笺暖白**），将 7 套内置菜单图标统一重绘为流光丝绸风格，并新增 **极光流影**、**松岚暮雾** 两套左暗右景无人物预装背景主题及 DIY 背景选项。

## v1.11.0

### English

- **Unified dark CLI workbench.** Remove Conversation mode and phone-remote chat control, promoting the full-screen dark CLI workspace to the sole interface. A pinned **Projects** tab in the unified header switches smoothly between the dark project overview and open terminals with zero drawer overlays.
- **Streamlined project overview & sidebar.** Filter projects by group or search (`⌘/Ctrl + K`), inspect full Git branch and working-tree status, and launch with one clean split CLI button per row (defaulting to each project's last-used CLI, with a dropdown for all installed CLIs plus explicit full-access entries for `cmd` and `agy`). The left sidebar keeps running terminals on top, collapsible groups below, and persistent **Proxy** and **Phone remote** status buttons anchored at the bottom. All application dialogs now share the dark palette.
- **Right-rail session management & OpenCode v2 compatibility.** Add lightweight session filtering plus hover preview and delete controls in the right sidebar's session rail. Support OpenCode v2 SQLite tables (`session_v2`, `session_message`, `session_part`) for history listing, preview, size estimation (excluding non-context git snapshot metadata), cross-CLI handoff, and cascading deletion, while keeping OpenCode v1, MiMo Code, and Kilo compatible.
- **Terminal-only phone remote.** Simplify the LAN/Tailscale phone web client to pure terminal mirroring, retaining PIN auth, touch scrollback, and mouse-report stripping.

### 中文

- **深色 CLI 主工作台一体化。** 移除对话工作台与手机遥控对话，去掉旧浅色卡片页和抽屉壳，将深色多项目 CLI 终端直接升格为唯一主界面；顶栏最左固定「项目」标签，与运行中终端平级切换，无抽屉动画和明暗割裂。
- **清爽的项目总览与侧栏。** 停留在「项目」视图时铺满深色项目列表，支持分组筛选、实时搜索（`⌘/Ctrl + K`）、扫描导入、新建/编辑/删除与完整 Git 分支状态；每行收拢为单个「上次用的 CLI ▾」分体按钮（点左半直接续接启动，点 `▾` 选其他已装 CLI，含 `cmd`/`agy` 显式完全访问入口和空白终端）。左栏上半置顶「运行中」终端、下半默认折叠分组，底部常驻带状态指示点的「代理」和「手机远程」按钮；全应用弹窗统一深色化。
- **右栏会话管理与 OpenCode v2 兼容。** 右栏底部「会话」区补齐轻量筛选及悬停预览/删除，并兼容 OpenCode v2（`session_v2` / `session_message` / `session_part`）的列表、预览、体积估算（排除非对话的 git snapshot 元数据）、跨 CLI 交接与级联删除，同时保持 OpenCode v1、MiMo Code 与 Kilo 兼容。
- **手机远程回归纯终端镜像。** 精简局域网/Tailscale 手机端为纯粹的终端镜像查看与操作，保留 6 位 PIN 鉴权、本地触摸滚动与鼠标上报过滤。

## v1.10.1

### English

- Switch between open terminals from the Developer sidebar. Click a project to return to its last-used terminal, or select a specific CLI. A dot marks terminals waiting for attention. When tabs overflow in a narrow companion layout, use the searchable terminal list.
- Open the file tree and project sessions together on the right using the folder button. The sidebar starts collapsed and remembers its width and open state.
- Fix missing characters when several terminals are open by limiting WebGL rendering to visible panes.

### 中文

- 开发模式左栏按项目列出打开的终端。点项目名回到最近使用的终端，点 CLI 切到具体会话，待处理终端用圆点提示。伴生模式窄窗口放不下标签时，可搜索全部终端。
- 文件树与项目会话移至右栏，默认收起。点文件夹按钮展开，支持拖宽并记住开合状态。
- 修复打开多个终端后切换标签时出现的缺字，仅对可见窗格启用 WebGL 渲染。

## v1.10.0

### English

- **Conversation workspace upgrades.** Click any changed file in the project context or turn-change list to inspect a read-only, bounded unified Git diff (with a one-click toggle to full-file preview), attach line-anchored review notes that batch into the next prompt, queue follow-up messages while a turn is running (auto-dispatched only on clean completion, paused on errors/stops), view compact collapsible step/activity summaries inline inside assistant messages with live running/approval/queue badges in the project sidebar, and jump directly between Conversation mode and Developer terminal on the same project session.
- **Developer mode slimming.** Remove the subscription/rate-limit usage module across both workspaces (keeping Claude's local transcript context `%` badge on terminal tabs), along with legacy SSH server management (`servers.json` on disk is left untouched), Excel export (`rust_xlsxwriter`), the project-card restore-context modal (keeping backend `project_context` for Conversation mode), and the fixed three-pane "open a set" card button (keeping flexible multi-CLI Collaborate and Relax/Entertainment modes).
- **Terminal fixes.** Keep ordinary text selection available in the developer terminal when a CLI enables mouse reporting (hold Option/Alt to send clicks or drags to the CLI; wheel scrolling is preserved). Fix macOS WKWebView tab-bar squishing caused by `scrollbar-width: thin` overriding custom scrollbar height, ensure active tabs scroll fully into view after async branch/context/pane badge updates, and add narrow container-query compacting.

### 中文

- **对话工作台升级。** 点击右侧「项目现场」或「本轮改动」中的文件可直接查看只读、有界的统一 Git Diff（支持一键切换完整文件预览），点击代码行添加行级审阅批注并在发送时自动合并进提示词；支持模型处理期间排队后续跟进消息（仅在上一轮正常完成后自动接力，报错或停止时暂停保留）；将执行步骤与项目动态收纳为助手气泡内联可折叠摘要，并在左侧项目栏展示处理中/待批准/待发状态胶囊；支持对话顶栏「终端继续」与开发终端「对话打开」一键互跳续接当前项目会话。
- **开发模式精简。** 整体移除双工作台的限流/订阅用量查询模块（保留 Claude 终端标签本地转录的上下文占用百分比），并移除侧栏服务器管理（磁盘既有 `servers.json` 原样保留）、Excel 导出（移除 `rust_xlsxwriter` 依赖）、项目卡片「恢复现场」弹窗（后端 `project_context` 继续供对话模式项目现场使用）及写死三家的「开一套」按钮（保留多选灵活的「开协作」以及轻松/娱乐伴生模式）。
- **终端交互与适配修复。** 修复开发终端在 CLI 开启鼠标上报后无法拖动选中文字的问题（普通拖动选字，Option/Alt 加点击或拖动操作 CLI，滚轮保留原行为）；修复现代 macOS WKWebView 下 `.terminal-tabs` 因 `scrollbar-width: thin` 产生黑色滚动槽压扁标签高度的问题，并在分支/上下文/分屏徽标异步更新后自动将激活标签完整滚入可视区，避免右侧徽标与关闭键被遮挡。

## v1.9.9

### English

- Remove the developer sidebar's fixed 500px group height so all projects remain reachable by scrolling, including enlarged text and long names.
- Add Kilo CLI launch/resume, project-scoped SQLite history and handoff, and resident ACP conversations with native plan/code modes and separate model/effort configuration. Include Kilo in the phone assistant picker and restart resident sessions when custom configuration files change.
- Do not send conversation messages or accept completion-menu entries while an input method is composing. Track desktop composition state and recognize IME key code 229, including the WebKit sequence where composition ends before the confirming Enter keydown. Preserve normal Enter/Shift+Enter behavior; the phone's external-keyboard send shortcut also ignores IME confirmation keys.

### 中文

- 修复开发侧栏分组项目较多时被 500px 高度截断的问题，全部项目可随侧栏滚动，长名称正常省略。
- 新增 Kilo CLI 启动与续接、按项目隔离的 SQLite 历史与交接，以及常驻 ACP 对话；支持原生 plan/code 模式和独立模型/推理强度设置。手机端可选择 Kilo，自定义配置文件变化时重新建立常驻会话。
- 修复会话模式下按回车确认输入法候选字却直接发送的问题：跟踪桌面组合输入状态，并识别输入法键码229，兼容WebKit先结束组词再触发回车的顺序；输入法处理期间不发送、不执行补全选择，正常Enter/Shift+Enter不变，手机外接键盘的发送快捷键也排除输入法确认事件。

## v1.9.8

- Apply the bounded header/content/footer layout to common dialogs, including project/server forms, long snippet lists and expanded shared-memory editing. Preserve the nested website form and the file preview's four-row grid, so scrolling does not hide their actions.
- 通用弹窗统一限制高度并让内容区独立滚动，修复项目/服务器表单、长指令列表及展开记忆编辑时的裁切；单独适配嵌套网页表单与文件预览四行布局，保留原操作行为。
- Keep the phone-remote dialog within the available window height. Its header and action buttons remain visible while connection details scroll; compact spacing and shrinkable address rows handle small windows and enlarged UI without changing remote-stop/keep-connected behavior.
- 修复小屏或放大界面时「手机远程」弹窗顶部关闭键、底部操作按钮被裁切：限制弹窗高度，中间连接信息独立滚动，短窗口使用紧凑间距，长地址不撑宽；停止远程与保持连接的行为不变。

## v1.9.7

### English

- Recover Codex model and reasoning-effort selection when its local model cache is empty, missing or unreadable by using a bounded, read-only App Server `model/list` probe. Share discovery across model/effort requests; never create a conversation or hard-code model names. Failed discovery keeps a visible retry entry and preserves saved selections.
- Show generated/history image attachments on the phone through a PIN-authenticated, project-scoped media endpoint, with small opaque references in live events and reconnect snapshots instead of Base64 in the control queue. Bound media cache size, lifetime and concurrent reads; revoke cached media when remote access stops.
- Preview linked project text/Markdown, images and supported small videos directly on the phone. Keep file-root and symlink checks, HTML sanitization and media type/size limits; release media when leaving the view. This is not a general PDF/Office viewer or a project-external file browser.

### 中文

- 修复 Codex 本地模型缓存为空、缺失或无法读取时模型/思考深度入口消失：通过有界、只读的 App Server `model/list` 获取可选项，模型与强度查询共用探测，不创建对话、不写死模型名；查询失败保留重试入口和已有选择。
- 手机支持显示生成图片及历史图片附件，实时事件与重连快照只传不透明媒体标识，图片经 PIN 鉴权、项目隔离的独立通道读取，不把 Base64 塞进遥控队列；缓存大小、有效期和并发读取有界，停止远程访问时回收缓存。
- 手机可直接预览对话链接中的项目文本/Markdown、图片和受支持的小视频，保留目录边界、符号链接检查、HTML 净化及媒体类型/大小限制，离开预览时释放媒体；不提供完整 PDF/Office 查看器或项目外文件浏览。

## v1.9.6

### English

**Compatibility fixes**
- Avoid private class methods in the startup import graph and newer `Object.hasOwn` calls on older system WebKit. Add missing `String/Array.at`, structured-clone and microtask fallbacks before terminal creation and Markdown rendering, without replacing native implementations or weakening HTML sanitization.
- Fall back to safe plain text if conversation Markdown parsing or sanitization throws, so a completed answer remains visible and the send state can finish normally.
- Open project image and video links in the conversation preview instead of rejecting screenshots as binary text files. Media is identified from file bytes and remains size- and path-bounded; video playback stops when the preview is closed or replaced.
- Give recognized Codex image results a separate bounded transport path on both Intel and Apple Silicon. Keep ordinary messages at 1 MiB and the turn at 64 MiB; validate raster content before displaying up to 8 MiB / 8 generated images, deduplicate completion snapshots, and restore generated attachments from history without opening arbitrary saved paths. Large images are not broadcast through the phone control queue.
- Validate Codex history metadata and read content from the same safely opened file handle, reject symbolic-link entries, and bound metadata reads to avoid a file replacement window and unbounded header allocation.

**Build maintenance**
- Fix Intel Mac architecture verification on older Xcode by placing the input file before `lipo -verify_arch`. Add an existing-tag Intel-only backfill workflow with pinned source commit/version checks and no asset overwrites; no application code or published tags are changed.
- Use frozen dependency lockfiles for all desktop release jobs and fail an upload if an expected installer is missing.

### 中文

**兼容修复**
- 移除启动导入链中的类私有方法语法，并替换旧系统 WebKit 缺失的 `Object.hasOwn` 调用；在创建终端、渲染 Markdown 前补充缺失的 `String/Array.at`、结构化克隆及微任务能力，不覆盖已有原生实现，也不削弱 HTML 净化。
- 对话 Markdown 解析或净化抛错时降级为安全纯文本，避免已完成的回复无法显示、发送状态无法结束。
- 修复会话中点击截图、视频链接时误入文本预览而被当二进制文件拒绝的问题；按文件内容识别媒体并保留大小、路径边界，关闭或切换预览时停止视频播放。
- Intel 与 Apple Silicon 共用 Codex 生图结果的独立有界接收通道，普通消息仍限 1 MiB、全轮协议仍限 64 MiB；图片验格式后显示，每轮合计最多 8 MiB / 8 张，完成快照去重，历史可恢复图片附件，不读取任意 savedPath；大图片不进入手机遥控消息队列。
- Codex 历史在同一安全打开的文件句柄上完成归属校验和读取，拒绝符号链接文件，并限制元数据首行大小，避免校验后文件替换窗口和无界头部内存分配。

**构建维护**
- 修正旧版 Xcode 的 Intel Mac 架构校验命令顺序，把输入文件放在 `lipo -verify_arch` 前；增加按现有标签固定源码及版本、仅补 Intel 包且拒绝覆盖附件的手动流程，不改应用代码或已发布标签。
- 所有桌面发布任务统一按锁文件安装依赖；预期安装包缺失时上传步骤明确失败。

## v1.9.5

### English

**Added**
- Add a dedicated Intel Mac release job (`macos-15-intel`, `x86_64-apple-darwin`) that builds an ad-hoc-signed `Roster_<version>_x64.dmg`, verifies the app architecture/signature and DMG before upload, and publishes it alongside the existing Apple Silicon and Windows artifacts starting with v1.9.5. Older releases and tags are unchanged.
- Pi (`pi`) is added as the ninth registered CLI and conversation assistant. Its Developer-mode sessions use the native `pi` command; conversation history is scoped by the transcript header's project `cwd` and current `parentId` branch, with preview, exact-ID resume (`pi --session <full-id>`), handoff and deletion of the target history file. On Windows, native initial-prompt launch accepts `.exe` binaries and explicitly rejects npm `.cmd` wrappers; Windows hardware validation is not claimed.
- The conversation adapter uses Pi RPC and exposes only `read`, `grep`, `find` and `ls` by default. Pi has no native permission/approval mode or OS sandbox in this integration, and no writable mode is registered. Extensions, MCP, skills and prompt templates are disabled; custom slash expansion is not enabled. Roster's `/model` and `/effort` remain available, passing provider/model IDs through and mapping effort to `--thinking`. Dynamic model/thinking discovery is not treated as authoritative. Pi has no supported subscription quota API here, and no context window is assumed or hard-gated.
- Pi joins the resident structured-session pool: Codex retains its independent App Server pool, while the other seven resident adapters, including Pi, share a pool of up to four idle processes with a 30-minute idle limit. Command Code (`cmd`) remains the per-turn process exception.

**Maintenance**
- Remove obsolete game-center planning documents and all tracked files under `.stitch/` and `design/guofeng-3d/`, including the offline asset builders. Keep the prebuilt production theme assets, crop metadata and runtime regression checks; existing ignored local art files are untouched, and both retired design directories are now ignored in full.

### 中文

**新增**
- 发布流水线新增独立 Intel Mac 构建（`macos-15-intel`、`x86_64-apple-darwin`），生成 adhoc 签名的 `Roster_<版本>_x64.dmg`，上传前校验应用架构、签名与 DMG 完整性；从 v1.9.5 起与现有 Apple Silicon、Windows 包一同上传，旧版本及标签不变。
- 新增第九家 CLI 与对话助手 Pi（`pi`）。开发模式使用原生命令 `pi`；对话历史按转录 header 的项目 `cwd` 和当前 `parentId` 分支隔离，支持预览、按完整 ID 精确续接（`pi --session <完整id>`）、交接，以及删除目标历史文件。Windows 原生初始提示启动只接受 `.exe`，明确拒绝 npm 的 `.cmd` 包装器；不宣称已通过 Windows 实机验收。
- 对话适配器使用 Pi RPC，默认只开放 `read`、`grep`、`find`、`ls` 只读工具。此次接入没有 Pi 原生权限/审批档位，也不提供 OS 沙箱，不登记可写档；关闭扩展、MCP、skills 与 prompt 模板，不启用自定义 slash 展开。Roster 的 `/model` 和 `/effort` 仍可用：provider/model ID 原样传递，推理强度映射到 `--thinking`。动态发现的模型与 thinking 列表不视为权威全集。Pi 没有可用的订阅额度 API，因此不加入 quota 显示；不猜上下文窗口，也不做硬拦截。
- Pi 加入常驻结构化会话池：Codex 保留独立 App Server 池，其余七家常驻适配器（含 Pi）共用最多 4 个空闲进程，空闲 30 分钟回收。Command Code（`cmd`）仍是每轮单独启动进程的例外。

**维护**
- 清理旧游戏中心设计/实施文档，并移除 `.stitch/` 和 `design/guofeng-3d/` 下所有已跟踪文件（含离线素材构建脚本）。保留已生成的生产主题资源、裁剪元数据和运行时回归检查；本地已忽略的美术源文件不动，两个退役设计目录改为整目录忽略。

## v1.9.4

### English

**Added**
- The conversation composer accepts ordinary file and folder drops as quoted paths at the cursor, while supported images remain attachments. Draft text is preserved; dropping files does not send a message, read ordinary file contents or change CLI permissions.
- agy gains an opt-in full-access launch option in Developer mode, added at the user's request. Right-clicking the `agy` badge on a project card now opens the same small menu as `cmd`, with「完全访问（--dangerously-skip-permissions）」to start the terminal without per-tool approval prompts. Left-click, history resume and restored tabs still use the plain command; the option is never the default, it is styled as dangerous, and tabs started with a bypass keep a red badge whose title names the actual flag. The conversation workspace's agy modes are unchanged.

**Fixed**
- Native file drops now respect the locked WebView backend's platform coordinate units, fixing missed or wrong-pane drops on Retina macOS. Terminal paths use xterm's negotiated paste mode through the existing startup queue; invalid paths and unavailable terminals show errors, and an overflowing startup paste is rejected whole instead of leaving a partial path or paste marker.
- Dropping more than four images into an empty conversation composer now reports the attachment limit instead of silently discarding the extra images.

### 中文

**新增**
- 会话输入框支持将普通文件和目录以带引号的路径插入光标处，支持的图片仍作为附件；保留原草稿，不自动发送、不读取普通文件内容，也不改变 CLI 权限。
- agy 新增用户点名要求的开发模式「完全访问」启动项。**右键项目卡片上的 `agy` 色标**会弹出与 `cmd` 相同的小菜单，可选「完全访问（--dangerously-skip-permissions）」以免逐条确认的方式打开终端。左键、历史续接与恢复标签仍是不带绕过参数的裸命令；这一项绝不是默认，按危险档配色，以绕过参数启动的标签徽标保持红色，title 写明实际参数。对话工作台的 agy 档位不变。

**修复**
- 原生文件拖放按当前锁定的 WebView 后端区分平台坐标单位，修复 Retina Mac 上拖不到终端或误落其他窗格；终端路径改走 xterm 协商后的粘贴模式，继续共用启动输入队列。非法路径或终端不可用时明确报错，启动缓存不足时整段拒绝粘贴，避免留下半截路径或粘贴标记。
- 空会话输入框一次拖入超过 4 张图片时明确提示附件上限，不再静默丢弃多余图片。

## v1.9.3

### English

**Added**
- Project video preview in the Developer file tree: click MP4, M4V, MOV, WebM or OGV to play with native playback, seeking, volume and fullscreen controls. Large files stream on demand from a project-scoped local reader. Closing or switching files releases the video; hiding the workspace pauses it. Codec support follows the system WebView; unsupported videos show a clear message.

### 中文

**新增**
- 开发模式文件树支持项目视频预览：点击 MP4、M4V、MOV、WebM 或 OGV，可播放/暂停、拖动进度、调整音量和全屏。大文件按需读取，关闭或切换文件释放视频，隐藏工作台时暂停；编码支持取决于系统 WebView，不兼容时显示明确提示。

## v1.9.2

### English

**Fixed**
- File-tree drag labels now clean up after lost mouse-release events, cancelled drags, focus/visibility changes and tree/terminal lifecycle changes. Starting another drag also removes any orphaned label, while a bounded idle fallback prevents it from remaining indefinitely.
- Stopping a phone conversation during history preparation now cancels it before an assistant starts and reports the stopped state to the phone. Cancelled preparation cannot clear a newer request's project reservation; desktop and phone requests share the preparation/activity limit.

### 中文

**修复**
- 文件树拖拽标签在松开事件丢失、取消、焦点/可见性变化及树/终端切换时清理；新拖动也会移除孤立标签，并有空闲兜底，避免蓝色文件夹名一直残留。
- 手机远程在准备历史期间点停止，会在助手启动前取消并向手机回传已停止；旧准备任务不会清掉同项目新请求的占用，桌面与手机共用准备/运行数量限制。

## v1.9.1

### English

**Fixed**
- Swiping in the phone's Terminal tab no longer types garbage like `aN;NaNM` into the desktop CLI. When the running program had mouse mode on (Claude Code does), the bundled xterm beta turned touch swipes into mouse-wheel reports — with `NaN` coordinates on HarmonyOS — and sent them to the desktop terminal, where the CLI treated the tail as typed text. The phone now scrolls locally and never sends mouse reports; the desktop also strips any mouse report arriving from the phone before it reaches the terminal. Keyboard input and the key row are unchanged.

### 中文

**修复**
- 在手机「终端」标签里滑动，不会再往电脑上的 CLI 输入框灌 `aN;NaNM` 之类的乱码。原因是：终端程序开了鼠标模式时（Claude Code 会开），手机页内置的 xterm 测试版会把触摸滑动变成鼠标滚轮上报发给电脑，鸿蒙上坐标还算成了 `NaN`，CLI 只认出前半截、剩下的当成了输入。现在手机上滑动只在本地滚动，不再发任何鼠标上报；电脑端也会把手机发来的鼠标上报剥掉再写入终端。键盘输入和快捷键行不受影响。

## v1.9.0

### English

**Added**
- Phone remote now drives the conversation workspace, like the Codex mobile app: pick a project, browse the merged history of all CLIs, open a session, send an instruction and watch the reply stream in, stop a turn, and pick the CLI's own permission mode (full-access modes ask for confirmation). The desktop stays the only executor: phone requests go through the same send path as the desktop composer (one turn per project, concurrency cap, memory, resume and over-window checks), the desktop shows phone-started turns live, and the phone can join a turn already running. Phone and desktop share one event reducer. Terminal mirroring moved to its own tab.
- The phone-remote panel is available from both workspaces and can keep running in the background with a visible indicator; closing or stopping it still revokes the PIN and disconnects phones. The panel now also lists the machine's Tailscale address with its own QR code (the server already accepted Tailscale peers).
- **Android app (optional).** `mobile-android/` is a small native WebView shell (`mobile-android/build.sh` builds a ~110KB APK offline with the SDK command-line tools, no Gradle). It remembers the computer, opens the phone page full-screen, and can be picked directly when scanning the panel's QR code. The UI still comes from the desktop, so phone-page updates need no reinstall. Cleartext HTTP is only allowed to LAN / Tailscale / `.local` hosts; every other link opens in the system browser.

**Fixed**
- Developer-mode cross-CLI handoff to OpenCode, MiMo Code and cmd now passes the handoff-file instruction as a native initial message, matching size rotation instead of racing CLI startup with timed terminal input. Conversation-mode handoff keeps its source until the first turn succeeds, so a target thread created before a failed/cancelled prompt cannot lose the source on retry.
- Abort a terminal's entire startup input batch when its launch write fails, including keystrokes arriving during startup; failed/cancelled queues cannot replay input into a shell.
- Developer-mode size rotation now launches a registered CLI directly from the backend with native initial-message arguments, without a shell or timed PTY typing. The UI reports only a launch request, not unverified assistant readiness. Initial messages are never saved into the tab's resume command; Windows script wrappers are rejected for this path instead of falling back to a shell.
- Developer mode can rotate an oversized session into a new session of the same CLI with a bounded handoff summary, without resuming, truncating or deleting the original transcript.
- Terminal close confirmation uses the registered assistant name, never its full launch command; long text wraps inside the dialog.
- Restore imports the actual resume-command helpers and preserves unprocessed/failed tabs in their original order until startup succeeds. Each attempt logs its result, slow starts show a notice, and explicitly closed tabs are not resurrected. Startup-write failure is no longer hidden by a later successful buffered write.
- Project-card CLI context menus use document-level delegation, so the cmd full-access menu survives card redraws.

**Notes**
- The phone remote is LAN + PIN over plain HTTP, restricted to private-network and Tailscale peers; use it only on a trusted network or over Tailscale. TLS, persistent pairing and push notifications are not included yet; approvals are still answered on the desktop.
- The Android APK is signed with the builder's local debug key for sideloading. On HarmonyOS NEXT, the Android Tailscale app running inside the compatibility container does not route native apps' traffic; use a native HarmonyOS Tailscale client or the LAN address.

### 中文

**新增**
- 手机远程可以像 Codex 手机端一样遥控对话工作台：选项目、看各家 CLI 合并的历史、打开会话、发指令并实时看回复、停止当前一轮，并按各家 CLI 自己的权限档位执行（不开沙箱的档位要二次确认）。电脑是唯一的执行者：手机请求与桌面输入框走同一条发送路径（同一项目一轮、并发上限、记忆附加、续接与超窗复核），手机发起的一轮在电脑上同步显示，手机也能中途接上电脑正在跑的一轮；两端共用同一个事件归并。终端镜像移到单独的标签页。
- 「手机远程」面板在两个工作台都能打开，可选「保持连接」在后台运行并显示标记；关闭或停止仍会立即作废 PIN 并断开手机。面板还会列出本机的 Tailscale 地址和对应二维码（服务端本来就放行 Tailscale 来源）。
- **安卓 App（可选）**：`mobile-android/` 是一个很小的原生 WebView 外壳，`mobile-android/build.sh` 只用 SDK 命令行工具离线构建约 110KB 的 APK（不走 Gradle）。它记住电脑地址、全屏打开手机页，扫面板二维码时可直接选它打开；界面仍由电脑提供，手机页更新无需重装。明文 HTTP 只放行局域网 / Tailscale / `.local` 地址，其他链接一律交系统浏览器。

**修复**
- 开发模式跨 CLI 交给 OpenCode、MiMo Code、cmd 时，也改用原生初始消息传递交接文件提示，不再延时盲打终端。会话模式保留交接来源直到首轮成功，避免目标会话先创建、首条请求随后失败/取消时，重试丢失来源内容。
- 终端启动写入失败时立即终止整个启动输入批次，包括启动期间新键入的内容；失败/取消的队列不再把缓存文字发给 shell。
- 开发模式超窗轮换由后端直接启动登记 CLI，以原生初始消息参数携带交接，不经过 shell 或延时盲打 PTY；界面只报告已请求启动、不冒充助手已就绪，初始消息不写入标签恢复命令；Windows 脚本包装器在这条路径明确拒绝，不回退 shell。
- 开发模式的超大会话也可带有界摘要轮换到同一家 CLI 的新会话，不续接、截断或删除原始转录。
- 关闭终端确认只显示登记的助手名称，不再显示整条启动命令；长文本在弹窗内换行。
- 补齐恢复续接命令的函数导入，未处理/失败标签按原顺序保留到启动成功。每条恢复记录结果、等待过久有提示，主动关闭的标签不会复活；启动命令写入失败不再被后续成功输入掩盖。
- 项目卡片 CLI 右键改用文档级事件委托，cmd 完全访问菜单在卡片重绘后仍可用。

**说明**
- 手机远程的威胁模型仍是「局域网 + PIN、明文 HTTP」，只接受私网与 Tailscale 来源；请只在可信网络或 Tailscale 下使用。TLS、持久配对、推送通知尚未做；审批仍需在电脑上处理。
- 安卓 APK 用构建者本机的 debug 证书签名，供自己侧载安装。鸿蒙 NEXT 上跑在卓易通兼容容器里的安卓版 Tailscale 管不到鸿蒙原生应用的流量，请改用鸿蒙原生 Tailscale 客户端，或在家直接用局域网地址。

## v1.8.0

### English

**Added**
- **Session size budget.** Every history row now carries the session's on-disk size together with an estimated token count and a three-band state (`ok` / `long` / `over`), computed by the backend only. Each CLI's context window is registered with its source — `codex` 272k from `~/.codex/models_cache.json`, `cmd` 1048576 from its own context-overflow error, `mimo` 1M from `mimo models`, the rest conservative — and every size is labelled as an estimate. SQLite-backed CLIs are measured with `SUM(LENGTH(CAST(data AS BLOB)))`; agy's shared `history.jsonl` is counted per session.
- **Oversized sessions are no longer resumed blindly.** Roster asks first and offers the way out: continue in a **new session of the same CLI carrying a bounded handoff summary** — the same 24-message / 18KB brief used for cross-CLI handoff — leaving the old session untouched. Auto-opening the newest history skips such a session with a hint instead of opening a doomed one, and Developer mode's tab restore and「Open CLI」move on to the newest session that is not gated (the skip is logged).

**Notes**
- The gate applies only where the on-disk history *is* the next request: `cmd` (whole transcript replayed per turn; a 1.27M-token request was rejected in the field), `mimo` / `opencode` (session load reads every stored part; a 41.9MB session once hung the CLI and its compaction). `claude` / `codex` / `grok` / `agy` / `qwen` keep the size badge but are never blocked — their transcripts are append-only logs and the CLI compacts on its own (this machine has a 22MB Claude and a 210MB Codex session in daily use).
- Running the budget against real history before release corrected two calibration errors: MiMo's window had been registered 5× too small, and gating had to be separated from the badge so long-lived Claude/Codex sessions are not blocked.

### 中文

**新增**
- **会话体积预算**：历史行现在带会话体积、估算 token 与三档状态（`ok` / `long` / `over`），**只由后端计算**。各家的上下文窗口逐家登记并写明出处——`codex` 272k 取自 `~/.codex/models_cache.json`、`cmd` 1048576 取自它自己回的上下文超限报错、`mimo` 1M 取自 `mimo models`，其余取保守默认；一切体积都标明「估算」。SQLite 家族用 `SUM(LENGTH(CAST(data AS BLOB)))` 量，agy 那个共用 `history.jsonl` 按会话行累计。
- **超窗会话不再闷头续接**：Roster 先问一句，并给出出路——**同一位助手开新会话 + 有界交接摘要**（沿用跨 CLI 交接那套 24 条 / 18KB），旧会话原样保留。自动打开最近历史时跳过并提示，不再打开一条注定失败的；开发模式恢复标签与「打开 CLI」顺延到没被拦的那条（跳过会写日志留痕）。

**说明**
- 只有"磁盘上的历史就是下一轮请求"的家才拦：`cmd`（每轮回放整条转录，实测 1.27M token 的请求被拒）、`mimo` / `opencode`（加载会话要读整份 part 数据，曾有一次 41.9MB 会话把 CLI 与压缩一起卡死）。`claude` / `codex` / `grok` / `agy` / `qwen` 保留体积徽标但**永不拦**——它们的转录是只增日志、由 CLI 自己压缩（本机就有 22MB 的 Claude、210MB 的 Codex 会话在天天使用）。
- 发版前拿真实历史核对，纠正了两处判据：MiMo 窗口原先登记小了 5 倍；"拦"必须与"只是提示"分开，否则会挡住能跑的会话。

## v1.7.0

### English

**Added**
- Command Code (`cmd`) gains an opt-in full-access mode, added at the user's request. In the conversation workspace the mode picker now offers「完全访问」next to the default read-only mode; that turn runs `cmd --yolo` instead of `--permission-mode plan`. In Developer mode, right-clicking the `cmd` badge on a project card opens a small menu that can start the terminal with `--yolo` as well. The default entry in both places is always the plain command (no bypass flags), the option is never the default, it is styled as dangerous, and tabs started with a bypass keep their badge red with an explanatory title.

### 中文

**新增**
- Command Code（`cmd`）新增用户点名要求的「完全访问」档。对话工作台的档位选择器在默认的只读档旁边多出「完全访问」：选中后那一轮跑 `cmd --yolo` 而不是 `--permission-mode plan`。开发模式下**右键项目卡片上的 `cmd` 色标**会弹出小菜单，可以直接用 `--yolo` 启动终端。两处的默认项永远是不带绕过参数的裸命令，这一档也绝不是默认档，界面按危险档配色，以绕过参数启动的标签徽标保持红色并带说明 title。

## v1.6.1

### English

**Fixed**
- Project shared memory now states its own convention in the injected reference block: which store is authoritative (`.memory/`, a link to the Claude project memory), where to write when the user says "update memory" (the topic files) and where ordinary conclusions go (`inbox/`), and that the assistant must not fall back to its own CLI's memory (Grok's `memory`, Command Code's `/memory`, Codex's `~/.codex/memories/`). The pointer block written into `CLAUDE.md` / `AGENTS.md` and the seeded index template carry the same rule, and the shared-memory panel says it plainly.

### 中文

**修复**
- 项目共享记忆把自己的约定写进了注入的参考资料块：正本在 `.memory/`（指向 Claude 项目记忆的链接）、用户说「更新记忆」时改专题文件、平时的结论写 `inbox/`，并明确不允许改用助手自己 CLI 的记忆（Grok 的 `memory`、Command Code 的 `/memory`、Codex 的 `~/.codex/memories/`）。应用写进 `CLAUDE.md` / `AGENTS.md` 的指针块与新建索引模板同步这条规则，面板文案也直说了。

## v1.6.0

### English

**Added**
- Command Code joins the registered CLI list under its own command name **`cmd`** (the menu label, tab badge, history group and terminal command all read `cmd`; `cmdc` is used on Windows, where `cmd` is the system shell): project-card launch button, tab badge, card history (list / preview / delete), cross-CLI handoff as both source and target, and session restore (`cmd --session <id>` for one specific session). Sessions live in `~/.commandcode/projects/<slug>/<id>.jsonl` with `.meta.json` / `.checkpoints.jsonl` sidecars; because the directory slug is the CLI's own non-reversible encoding, project ownership is re-verified from each transcript's header `cwd`, and only files whose name matches the header id are listed. The old spellings `command-code` / `commandcode` / `cmdc` are aliases of `cmd`.
- Restoring a Command Code tab no longer appends `--continue` (that flag only resumes interactive conversations, so a `-p` session from the conversation workspace made it exit into a dead shell): the restore path looks up the newest on-disk session for that project and resumes it by exact id, or starts a fresh session when there is none.
- The conversation workspace runs Command Code as its eighth assistant. It has no ACP or app-server, so it is the first adapter that spawns one `cmd --print=<prompt> --output-format json` process per turn and parses the NDJSON event stream (`run_start` → `text_delta` / `message_update` → tool events → `run_end` + `result`), resuming with `--session <id>`. `/model` lists its model catalog and `/effort` the levels it reports for the current model.
- Command Code conversations are read-only by design: that CLI's own print-mode gate blocks `write_file` / `shell_command` unless the built-in `--yolo` bypass is passed, and Roster never adds bypass flags, so the mode picker offers only its `plan` mode. Use Developer mode when you want it to edit files.
- The usage panel gains a Command Code tab: it reads the key from that CLI's own `~/.commandcode/auth.json` (or `COMMAND_CODE_API_KEY`) and calls the official `/alpha/billing/credits` and `/alpha/billing/subscriptions`, showing the 5-hour and weekly windows, the plan, and the current period's credit balance. A custom `COMMANDCODE_API_URL` is skipped, the key is never stored or logged, and a failed refresh falls back to a clearly labelled cached snapshot.

### 中文

**新增**
- 新增 Command Code 登记，**id、显示名与命令名统一用它自己的 `cmd`**（菜单、标签徽标、历史分组和终端命令都显示 `cmd`；Windows 上 `cmd` 是系统 shell，改用 `cmdc`）：项目卡片启动按钮、标签色标、卡片历史（列表/预览/删除）、跨 CLI 交接的来源与目标，以及会话恢复（指定会话用 `cmd --session <id>`）。历史位于 `~/.commandcode/projects/<slug>/<id>.jsonl`，旁挂 `.meta.json` / `.checkpoints.jsonl`；目录名是该 CLI 自己不可还原的编码，项目归属一律读文件首行的 header `cwd` 复核，且只列出文件名与 header id 一致的文件。旧写法 `command-code` / `commandcode` / `cmdc` 都作为 `cmd` 的别名。
- 恢复 Command Code 标签不再补 `--continue`（该参数只认交互会话，对话工作台跑出来的 `-p` 会话会让它直接退出、标签变成死 shell）：改为先查本项目最新的磁盘会话、用精确 ID 续，没有会话才开新会话。
- 对话工作台新增第八家助手 Command Code。它没有 ACP / app-server，是首个"每轮跑一个 `cmd --print=<prompt> --output-format json` 进程 + 解析 NDJSON 事件流"的适配器（`run_start` → `text_delta` / `message_update` → 工具事件 → `run_end` + `result`），续接用 `--session <id>`；`/model` 列出它的模型目录，`/effort` 列出它按当前模型自报的档位。
- Command Code 的对话按设计只读：该 CLI 自己的 print 模式会拦下 `write_file` / `shell_command`，除非传内置的 `--yolo` 绕过，而 Roster 从不添加这类参数，所以档位选择器只提供它自己的 `plan` 档。需要它改文件请用开发模式。
- 用量面板新增 Command Code 档：读取该 CLI 自己 `~/.commandcode/auth.json` 里的 key（或 `COMMAND_CODE_API_KEY`），调用官方 `/alpha/billing/credits` 与 `/alpha/billing/subscriptions`，显示 5 小时 / 每周窗口、计划档位与本期额度余额。自定义 `COMMANDCODE_API_URL` 直接跳过；key 不落盘、不打印，查询失败会回退到明确标记的缓存快照。

## v1.5.1

### English

**Fixed**
- WebGL terminals no longer garble long or side-by-side sessions: the bundled xterm.js trio is updated to the beta carrying the texture-atlas merge/overflow fix (#6038) and the shared-atlas reset fix (#6014), a lost WebGL context is re-attached automatically instead of falling back to the DOM renderer forever, and returning from background clears the atlas.
- Conversation and Developer views no longer race: an approval answer is bound to the project and run that asked (switching away no longer leaves it stuck in "submitting"), cancelling while a turn is still connecting is queued and replayed once start lands, concurrent paste/drop can no longer exceed the attachment limit, a failed project-memory lookup after terminal creation no longer marks a live terminal as failed, and stale file-tree results no longer overwrite the active tree.
- OpenCode session deletion enables foreign keys, so messages and parts are removed with the session instead of becoming orphans; transcript image placeholders are removed by the original image index (a skipped image no longer deletes another image's placeholder); OpenCode/MiMo history search falls through to the next database instead of stopping at an empty one.
- Shared-memory saving no longer fails permanently once 100 backups exist: the oldest history is pruned to make room.
- Terminal input no longer blocks the IPC thread (writes moved to the blocking pool); FIFO files no longer hang file reads (type is checked before opening); terminals opened from "Open in terminal" are reaped instead of left as zombies; one unreadable transcript entry no longer aborts the newest-file search.
- Usage panel: Claude credentials follow `CLAUDE_CONFIG_DIR`, OAuth usage requests honor the configured proxy, and a failed curl write no longer leaves a stuck child process.
- The phone remote panel can no longer leave its previous listener running when stopped and quickly reopened; a stop that happens before the server subscribes is detected, so the port is released.
- HEIC/HEIF images are classified as images instead of `video/mp4`; Claude transcript and agy history reads are size-bounded, and agy deletion fails closed on oversized history.

**Security**
- Project-memory writes refuse symlinked `CLAUDE.md` / `AGENTS.md` / `.gitignore`, so a malicious repository can no longer redirect the pointer block into files outside the project (Unix opens with `O_NOFOLLOW`, multi-hardlink targets are rejected, detach skips links too).
- Internal reads (CLAUDE.md summaries, project settings, git config, state JSON) are capped and refuse links/FIFOs; `open_url` only allows http/https; front-end log lines are limited to 8 KiB; usage-cache temp files get unique names with `create_new`; the data directory is tightened to 0700 and atomic writes to 0600.
- Project cards, servers, snippets and terminals escape `data-id`, `title` and tool classes; file previews use the same DOMPurify configuration as the conversation workspace; http(s) links in previews go through `open_url`; resume session IDs beginning with `-` are rejected instead of becoming CLI options.
- `read_file` / `write_file` are confined to saved projects; the file tree no longer lists symlinks (same as the conversation workspace); the instance lock follows the data directory actually in use.
- The phone remote server accepts only private-network peers (RFC1918, link-local, Tailscale 100.64/10, IPv6 ULA/link-local); public sources get 403 before PIN entry, and mobile pages send `no-store` / `nosniff` / `no-referrer` headers. Plain-HTTP sniffing remains possible on untrusted networks (TLS is not implemented).
- highlight.js is upgraded to 11.12.0, fixing the quadratic C/C++ `FUNCTION_DECLARATION` ReDoS (issue #4362).

**Changed**
- The shared-memory dialog now states the canonical file location and what the automatic progress journal does and does not touch.

### 中文

**修复**
- WebGL 终端不再花屏：xterm.js 三件套升级到含图集合并/溢出修复（#6038）与共享图集重置修复（#6014）的 beta；WebGL 上下文丢失会自动重挂，不再永久退回 DOM 渲染器；从后台恢复时清空图集。
- 对话与开发模式不再竞态：审批回答绑定发起项目与运行 ID（切走不再卡在「提交中」）；连接中取消会排队并在 start 落地后补发；并发粘贴/拖放不再超过附件上限；终端创建后的项目记忆探测失败不再把存活终端标成启动失败；文件树的过期目录结果不再覆盖当前树。
- OpenCode 删除会话开启外键约束，消息与部件随会话级联删除，不再留孤儿；转录图片占位按原始图片序号删除（跳过的图片不再误删其他图的占位）；OpenCode/MiMo 历史检索在空库时回退到下一个数据库。
- 共享记忆备份达到 100 份后不再永久无法保存：淘汰最旧历史腾位。
- 终端输入不再阻塞 IPC 线程（写入移到阻塞池）；FIFO 不再挂住文件读取（先查类型再打开）；「打开 CLI」拉起的终端会被回收，不再留僵尸进程；单个无法读取的转录条目不再中止最新文件搜索。
- 用量面板：Claude 凭据跟随 `CLAUDE_CONFIG_DIR`；OAuth 用量查询套用已配置代理；curl 写入失败不再留下挂死的子进程。
- 手机远程面板「停止后很快重开」不再残留旧监听：服务订阅关闭信号之前发生的 stop 也能被识别，端口正常释放。
- HEIC/HEIF 图片不再被误判成 `video/mp4`；Claude 转录与 agy 历史改为有界读取，agy 删除在超大文件上直接失败而不是只读写一部分。

**安全**
- 项目记忆写出拒绝符号链接的 `CLAUDE.md` / `AGENTS.md` / `.gitignore`，恶意仓库不能再把指针块写进项目外文件（Unix 用 `O_NOFOLLOW` 打开，拒绝多硬链接目标，detach 同样跳过链接）。
- 内部读取（CLAUDE.md 摘要、项目设置、git config、状态 JSON）加限并拒绝链接/FIFO；`open_url` 只放行 http/https；前端日志限长 8 KiB；用量缓存临时文件用唯一名并 `create_new`；数据目录收紧到 0700，原子写文件 0600。
- 项目卡片、服务器、片段、终端对 `data-id`、`title`、tool class 做转义；文件预览改用与对话工作台同一套 DOMPurify 配置；预览里的 http(s) 链接走 `open_url`；以 `-` 开头的续接会话 ID 会被拒绝，不再变成 CLI 选项。
- `read_file` / `write_file` 只能操作已保存项目内的文件；文件树不再列出符号链接（与对话工作台同口径）；迁移回退时实例锁跟随实际写入的数据目录。
- 手机远程只接受私有网段来源（RFC1918、链路本地、Tailscale 100.64/10、IPv6 ULA/链路本地），公网来源在猜 PIN 前直接 403；手机页补 `no-store` / `nosniff` / `no-referrer` 响应头。不可信网络上的明文 HTTP 嗅探风险仍在（尚未实现 TLS）。
- highlight.js 升级到 11.12.0，修复 C/C++ `FUNCTION_DECLARATION` 的二次方 ReDoS（issue #4362）。

**变更**
- 项目共享记忆弹窗写明正本位置，以及自动进度记录会做什么、不会动什么。

## v1.5.0

### English

**Added**
- OpenCode Go subscription usage now appears in the usage panel and next to the conversation assistant badge: Roster reads the existing `opencode-go` key from OpenCode's own `auth.json` and calls the official `GET /zen/go/v1/usage` endpoint for 5-hour, weekly and monthly percentages with reset times. Custom `opencode-go` gateways are skipped; the key only ever goes to the official host, and no conversation or model request is created.

**Fixed**
- Project memory now runs automatically in conversation mode: a compact status replaces the management dialog, successful substantive turns record bounded source-labelled progress excerpts, and subsequent requests reuse recent progress. Curated topics remain untouched; editing/recovery stay optional in Developer mode.
- Added project shared memory to both workspaces with one migrated preference, bounded reference injection/read receipts for ordinary conversations, and a confirmed Markdown editor with conflict checks and recoverable history. Existing off choices remain off; new projects default on. CLI security flags are unchanged, inbox/private memories are not automatically merged, and custom slash commands retain their native semantics.
- The conversation composer hides the snippet selector when empty. Saved snippets are labelled “Common instructions”; management and image attachment live under the compact “+” menu. Selecting an instruction still fills the draft without sending it.
- Extended resident sessions to Claude/agy/Qwen (bidirectional JSON) and Grok/OpenCode/MiMo Code (stdio ACP), preserving native modes, validated history resume, model/effort selection and local slash commands. A shared bounded pool reuses same-project/thread processes and releases them on errors/cancel, settings changes, workspace handoff, history deletion and exit. agy's current `event`/`step_update` protocol is now supported. OpenCode/MiMo retain native unattended restrictions on question/plan-transition tools so ACP cannot wait indefinitely for an unavailable UI. No other conversation is automatically compacted.
- Codex transcript loading retains bounded 64 MiB history headroom for appended native compaction records, keeping earlier chat visible when those records push a rollout past the former 32 MiB read boundary. Existing message/text/image output limits remain unchanged.
- Codex conversation turns now reuse a resident App Server and loaded thread when project, thread and launch settings match. Up to four idle servers are retained for 30 minutes; cancellation/errors, configuration changes, switching to Developer mode and app exit clean them up. Added per-turn preparation/total timing logs; HTTP transport still sends the model's required context, so this is not a guarantee of instant long-history replies.
- Transient reconnect notices disappear once the assistant responds or the turn completes, instead of leaving “Reconnecting... 5/5” visible beside a successful answer.
- Codex now follows the macOS system HTTPS proxy when no explicit process/Roster proxy is configured, addressing mismatched HTTP/WebSocket routes without weakening certificate verification. The default official route prefers native WebSocket continuation, with one stream retry before Codex's HTTP fallback; it no longer forces all conversations to HTTP. Custom providers/endpoints remain unchanged. Large histories may still require user-approved native context compaction; Roster never silently summarizes or deletes them.
- Dedicated `pnpm dev` / `pnpm build:dev` commands launch Roster Dev with a separate application identifier, data directory, backups and WebView preferences. It may run alongside production; the first launch seeds only the project list and never falls back to writing production storage.
- Codex long-thread resume now requests metadata only (`excludeTurns: true`). This prevents stored turns, images and tool output from exceeding the 1 MiB protocol-message limit before a new prompt can start. Conversation history continues to use the separate bounded transcript reader; existing history and transport safety limits are preserved.
- Product docs no longer advertise removed capabilities as current: Gemini, project ideas, the old per-turn “Allow project changes” toggle, and menu-bar usage. Conversation memory status no longer tells users to open a management panel that only exists in Developer mode.
- Developer-mode Codex resume now supplies the process-local `roster_openai_native` provider alias that conversation mode persisted onto official-route threads, so `codex resume` in the terminal can load those sessions again. Custom Codex providers remain untouched.
- OpenCode/MiMo Code ACP session loads now skip history replay, and oversized `session/update` notifications are dropped instead of aborting the live turn. Conversation history still comes from the independent transcript reader. ACP `agent_message` bodies and updates without `sessionId` are shown; a turn that finishes with no visible text is reported as a failure instead of removing the thinking placeholder.
- Grok conversation composer now keeps the selected permission mode (`plan` / `auto` / `bypassPermissions`) instead of mapping writable modes onto ACP `default` (Normal). Auto/always-approve stay on session `_meta` and the CLI flag; `session/set_mode` is only used for Plan. A short session rule tells Grok to name the Roster mode when asked, instead of calling auto/always-approve “normal chat”. Model and reasoning-effort menus read Grok ACP `modelState` (with a `grok models` fallback) so the composer is not left with only the mode row.
- Resident turns distinguish a long model wait from a hang: up to 15 minutes of silence is allowed before any structured output (needed for huge resumes and native `/compress`); after output has started, three minutes without a new line still fails the turn.
- Qwen’s native `/compress` is listed as a conversation slash command. It is Qwen’s own context summarizer (not Codex `thread/compact/start`) and only runs when chosen; Roster still does not auto-compact any CLI.
- Model/effort probes and login-shell command resolution no longer set `RLIMIT_FSIZE` on the child. OpenCode and MiMo Code embed a growing SQLite database whose checkpoint was SIGXFSZ-killed at any realistic ceiling, which left the OpenCode model picker silently empty. A size watchdog on the probe's own bounded output file still reaps runaway processes without capping the CLI's unrelated file writes.
- Conversation history now restores pasted images from OpenCode/MiMo Code sessions (SQLite `file` parts) instead of only showing `[Image N]` placeholders.
- A saved model or reasoning effort that the CLI no longer lists is dropped on refresh instead of being sent every turn; lists that are only examples (Claude help aliases, OpenCode/MiMo `--variant` examples) are never used to delete manual choices.
- OpenCode/MiMo Code protocol errors now carry their real message (`error.data.message`); previously MiMo could finish as a silent empty reply and OpenCode reported a misleading “check that the CLI is installed and logged in”.
- Hover actions under a message (copy / ask again) keep a 6px gap from the bubble and stay reachable while the pointer travels to them.

### 中文

**新增**
- 用量面板与对话助手徽标新增 OpenCode Go 订阅用量：读取 OpenCode 自己 `auth.json` 里的 `opencode-go` key，调用官方 `GET /zen/go/v1/usage` 拿 5 小时 / 周 / 月三档百分比与重置时间。`opencode-go` 配了自定义网关时跳过；key 只发官方地址，也不创建对话或发送模型请求。

**修复**
- 会话模式的项目记忆改为后台自动运行：只显示简短状态，正常结束且有实质进度的对话自动记录有来源标记的摘录，下次请求自动读取近期进度。人工专题不自动覆盖，编辑/恢复仅作为开发模式的可选高级操作。
- 两种工作台接入同一项目共享记忆偏好、普通会话有界资料附加/读取回执，以及明确确认的 Markdown 编辑、冲突检查和可恢复历史。保留旧关闭选择，新项目默认开启；不放宽 CLI 安全参数，不自动合并 inbox 或私有记忆，自定义命令保留原生语义。
- 对话输入框在没有片段时隐藏空下拉框，改称“常用指令”；管理和添加图片收进紧凑的“＋”菜单，有内容后才显示快捷选择。选择指令仍只填入草稿，不自动发送。
- Claude/agy/Qwen（双向 JSON）与 Grok/OpenCode/MiMo Code（stdio ACP）也接入常驻会话，保留原生权限档位、已校验历史续接、模型/强度和本地命令。共享有界空闲池复用同项目/线程进程，取消/错误、设置变化、切换开发模式、删除历史和退出时清理；适配 agy 当前的 `event`/`step_update` 输出。OpenCode/MiMo 沿用原生无头模式对提问/计划切换工具的限制，避免 ACP 等待不存在的答题界面。本轮不自动压缩其他历史。
- Codex 会话历史读取上限调整为有界 64 MiB，为原生压缩追加记录留出空间，避免文件刚超过原 32 MiB 边界就隐藏更早的聊天；消息数、文本和图片输出限额不变。
- Codex 对话改为常驻 App Server：同项目、同会话与启动设置的连续消息复用已加载线程，不再每轮启动/恢复/退出。最多保留 4 个空闲服务，空闲 30 分钟回收；取消/异常、配置变化、切换开发模式和退出应用时清理。新增准备时间与整轮耗时日志；HTTP 仍需发送模型所需上下文，不承诺长历史秒回。
- 重连提示在恢复回复或本轮结束后清除，不再在成功回答旁残留「Reconnecting... 5/5」。
- Codex 后台在没有显式进程/Roster 代理时沿用 macOS 系统 HTTPS 代理，修正 HTTP/WebSocket 路径不一致，不降低证书校验。默认官方路由恢复 WebSocket 优先，流断开重试一次后由 Codex 回退 HTTP，不再把所有会话强制为 HTTP；自定义 provider/地址不变。超长历史仍可能需要用户确认后执行原生上下文压缩，Roster 不静默摘要或删除历史。
- 增加 `pnpm dev` / `pnpm build:dev` 独立开发版入口，Roster Dev 使用单独应用标识、数据目录、备份和 WebView 偏好，可与正式版并行；首次仅复制项目列表，初始化失败也不回退写入正式版数据。
- Codex 续接长会话时请求仅返回会话元数据（`excludeTurns: true`），避免历史轮次、图片和工具输出聚合成超过 1 MiB 的通信消息，导致新提问还没开始就失败。对话历史仍通过独立的有界正文读取流程展示，原历史和通信大小保护保持不变。
- 产品文档不再把已移除能力写成当前功能：Gemini、项目想法、逐轮「允许修改项目」开关，以及托盘用量。会话记忆状态失败时也不再提示去打开只存在于开发模式的管理面板。
- 开发模式续接 Codex 时补上会话模式写进线程的进程局部 `roster_openai_native` 传输别名，避免终端里 `codex resume` 因找不到该 provider 失败。自定义 Codex provider 不受影响。
- OpenCode/MiMo Code 的 ACP 续接不再回放整段历史；过大的 `session/update` 会跳过而不是掐掉当前轮。对话历史仍走独立正文读取。补上 `agent_message` 整段正文，以及不带 sessionId 的更新；本轮结束后仍无可见回复时改为失败，不再让思考点消失成空白。
- Grok 对话设置不再把写入档映射成 ACP `default`（普通对话）。自动/始终批准走 session `_meta` 和 CLI 档位，只有规划模式才调用 `session/set_mode`。启动时写入短规则，问模式时按 Roster 档位回答，不再把自动/始终批准说成普通对话。模型和推理强度从 Grok ACP 的 `modelState` 读取（`grok models` 作兜底），避免设置面板只剩「模式」一行。
- 常驻对话把「还在等模型」和「已经开始输出却卡住」分开：还没有任何结构化输出时最多等 15 分钟（超长续接和 `/compress` 需要），一旦开始有输出，再空三分钟才失败。
- Qwen 对话斜杠补上原生 `/compress`（压缩模型上下文）。这不是 Codex 的 `thread/compact/start`，也不会自动执行；选了才跑。
- 模型/强度列表探测与登录壳命令解析不再给子进程设 `RLIMIT_FSIZE`。OpenCode/MiMo Code 内嵌的 SQLite 库只会越长越大，checkpoint 在任何现实取值下都会被 SIGXFSZ 打死，此前表现为 OpenCode 模型选择框静默为空。现在只对探测自己的有界输出临时文件做大小看门狗，既能收割跑飞输出，也不再误伤 CLI 的其他合法写入。
- OpenCode/MiMo Code 会话历史里的粘贴图片（SQLite `file` part）现在能恢复显示，不再只剩 `[Image N]` 占位。
- CLI 目录里不再提供的模型/推理强度会在刷新时丢掉，而不是每轮原样发出；只是示例的列表（Claude help 别名、OpenCode/MiMo `--variant` 示例）不会用来删手打的选择。
- OpenCode/MiMo Code 协议错误会带上真实原因（`error.data.message`）；此前 MiMo 可能以一轮静默空回复收场，OpenCode 会被误报成「请确认已安装并已登录」。
- 消息下方的悬停按钮（复制 / 重新提问）与气泡留 6px 间距，且鼠标移过去时保持可点。

## v1.4.1

### English

**Fixed**
- A data-directory lifetime lock prevents concurrent Roster instances from overwriting each other's project lists. Exit older versions before launching this update. Media layout listeners are now registered once per element, and “Back to latest” restores delayed-media following. Nested preview links resolve relative to the open document; line links open source view and highlight the requested line.
- Local file links in conversation messages now open in a read-only preview inside the conversation workspace instead of being silently swallowed or forcing a switch to Developer mode. The backend only reads bounded regular text files under the current project or its matching Claude memory directory; web links still open in the system browser.
- Opening or automatically resuming a conversation now lands on its newest message for every CLI. The initial follow-to-bottom also waits for historical images and videos to finish affecting layout, while any deliberate upward scrolling immediately cancels that follow behavior.
- Resumed Codex conversations are ordered by the JSONL file's last activity time instead of the thread's original creation timestamp, and returning from Developer mode refreshes the conversation sidebar immediately. A long-running thread continued today no longer appears buried under weeks-old history.
- Opening the usage panel now reuses the CLI installation result already maintained at startup and on window focus instead of hiding all tabs and probing again every time. Manual Refresh shows a visible state, explicitly rechecks capabilities and installation, and bypasses each provider's normal 60-second cache. Grok now makes a real read-only billing request through the official local `grok agent stdio` ACP process (`x.ai/billing`) without creating a conversation or sending a prompt; the structured local billing log remains a stale-data fallback only when that live query fails.

### 中文

**修复**
- 数据目录增加进程生命周期独占锁，阻止多份 Roster 用旧项目表互相覆盖；升级使用前应先退出旧版本。媒体布局监听改为每个元素只绑定一次，「回到最新」会恢复延迟媒体跟随；预览内链接按当前文档目录解析，带行号链接打开源码并定位、高亮目标行。
- 对话消息中的本地文件链接现在会直接在会话工作台内打开只读预览，不再被静默吞掉，也无需切换开发模式；后端只会有界读取当前项目或该项目对应 Claude 记忆目录中的普通文本文件，网页链接仍交给系统浏览器。
- 打开或自动续接任意 CLI 的历史对话时会直接定位到最新消息；历史图片和视频异步撑高布局后也会再次校准到底部，而用户主动向上浏览时会立即停止自动跟随。
- Codex 续接会话改按 JSONL 文件的最后活动时间排序，不再按线程首次创建时间；从开发模式切回对话模式时也会立即重读历史。今天仍在继续的长期会话不会再沉到数周前。
- 打开用量面板会直接复用应用启动和窗口聚焦时维护的 CLI 安装结果，不再每次隐藏所有标签并重复探测；手动刷新会显示明确状态，重查平台能力与安装状态，并绕过各家的普通 60 秒缓存。Grok 现在会通过官方本机 `grok agent stdio` ACP 进程真实请求 `x.ai/billing`，不创建对话、也不发送模型请求；只有实时查询失败时，才把结构化本地 billing 日志作为明确标记的旧数据兜底。

## v1.4.0

### English

**Added**
- **Grok subscription usage is now available alongside Claude and Codex.** The usage panel rechecks locally installed CLIs when opened or refreshed and hides every provider tab whose CLI is absent or whose usage backend is unavailable on the current platform. On macOS/Linux, Roster reads only the bounded, structured billing snapshot written by the official Grok CLI and shows the weekly/monthly utilization, reset time, subscription tier, data age, and an explicit stale warning. It never reads Grok credentials or calls the private billing endpoint directly. The observed log schema is beta rather than a public stable API; Windows hides Grok usage until an equivalent reparse-point-safe reader is available.

**Fixed**
- Claude terminal context percentages now prefer an explicit limit, then infer the window from the transcript model and observed usage instead of falling back to a stale fixed 200k window; canonical Opus 4.8 model ids are correctly recognized as 1M even without a suffix.
- Closing a successful cross-CLI handoff no longer recursively re-enters the handoff state sync and fails with `Maximum call stack size exceeded`; failure cleanup no longer reports the same stack overflow as a terminal-close error.

### 中文

**新增**
- **用量面板在 Claude、Codex 之外加入 Grok 订阅用量。** 打开面板或点刷新时会重新探测本机 CLI，没有安装或当前平台没有对应后端能力的 provider 标签不会显示。macOS/Linux 上，Roster 只会有界读取 Grok 官方 CLI 写下的结构化 billing 快照，显示周/月已用百分比、重置时间、订阅档位、数据年龄和明确的旧数据提示；不会读取 Grok 凭据，也不直接调用其私有账单接口。该日志结构目前属于 beta 观测而非公开稳定 API；Windows 在具备等价的 reparse-point 安全读取前会隐藏 Grok 用量。

**修复**
- Claude 终端上下文占比现在优先采用显式上限，其次按 transcript 模型和实际观测值推断，不再回退到已经过时的固定 200k 窗口；不带后缀的 Opus 4.8 canonical model id 也会正确识别为 1M。
- 成功完成跨 CLI 交接时不再递归进入交接状态同步并报 `Maximum call stack size exceeded`；异常回滚也不再把同一栈溢出连带报成终端关闭失败。

## v1.3.3

### English

**Changed**
- **Gemini has been removed.** It was the one CLI of the seven that could not be verified here — not installed, so no headless test of any tier was possible — and it was no longer needed in developer mode either. Its provider registration, permission tiers, `/model` and skill directories, history listing/preview/deletion/handoff, session parsing and resume command, registry entry and colour token are all gone. `~/.gemini/antigravity-cli/` belongs to agy, not Gemini, and is untouched; a regression test now pins that a Gemini session directory left on disk no longer appears in history while agy's history under the same parent keeps working.
- Qwen's parser no longer borrows other CLIs'. It used to fall back to the Gemini and OpenCode parsers; testing showed neither ever fires for Qwen — its stream carries only Anthropic-shaped events, has no OpenCode `part` field, and its `result` uses `subtype`/`is_error` rather than the `status` the Gemini branch checked. Had that branch ever fired it would have told a Qwen user "Gemini 处理失败".
- **The menu-bar tray no longer shows usage.** It reported only Claude's quota, which does not represent the state of someone switching between several CLIs, and a system-level menu bar is the wrong place for it. The "refresh usage" menu item and the 60-second background refresh (whose first run also triggered a keychain prompt) are gone with it. The header quota in the conversation workspace stays — it sits beside the assistant badge and belongs to that assistant.

**Fixed**
- **agy's read-only tier was never actually plan mode.** With `--disable-slash-commands` agy warns that `--mode` has no effect, and asked what mode it is in it cannot answer; without the flag it answers "规划模式". Read-only held only because agy's default tier happens not to write — a coincidence, not a guarantee. That flag exists solely to stop user text beginning with `/` from being executed as an agy command (Roster passes an unrecognised `/xxx` through as an ordinary prompt, so the risk is real), so it is now applied only when the prompt could actually be read as a command.
- Changing the model through `/model` did not drop a reasoning level the new model lacks, unlike the tuning panel. Codex accepts an unsupported level silently and downgrades it, so the setting looked applied and did nothing.
- A Codex process that died while an approval was pending left the turn hanging for up to an hour: the wait loop polled only the cancellation flag while the turn watchdog sets a different one, and no one reads stdout while waiting. It now also watches the turn timeout and the child process, and ends the turn with an explanation.
- An assistant that no longer exists could persist in local preferences — only the format of the stored id was checked, not whether it is still registered — so after Gemini's removal its last user reopened the app to a badge for an assistant that is gone.
- When all conversation slots are busy, the message no longer says "try again later" if the slots are held by turns waiting for your approval: waiting will not help, the approvals need answering.

### 中文

**变更**
- **移除 Gemini。** 它是七家里唯一无法在本机验证的一家——没有安装，任何档位都做不了无头实测——开发模式也不再需要它。provider 登记、权限档、`/model` 与 skill 目录、历史列表/预览/删除/交接、会话解析与续接命令、登记表条目与色标全部移除。`~/.gemini/antigravity-cli/` 属于 agy 而非 Gemini，未受影响；新增回归测试钉住：Gemini 的会话目录即便留在磁盘上也不再出现在历史里，而同一父目录下的 agy 历史必须继续可用。
- Qwen 的解析器不再借用别家。它此前会回退到 Gemini 与 OpenCode 两个解析器，实测这两条对 Qwen 一次都不会触发——它的流只有 Anthropic 形状的事件，没有 OpenCode 的 `part` 字段，`result` 用的是 `subtype`/`is_error` 而不是 Gemini 分支检查的 `status`。那条分支一旦真触发，还会给 Qwen 的用户报「Gemini 处理失败」。
- **菜单栏托盘不再显示用量。** 它只报 Claude 一家的额度，代表不了在多家 CLI 之间切换的实际状态，挂在系统级菜单栏里也不合适。菜单里的「刷新用量」和每 60 秒刷新的后台线程（首次运行还会触发钥匙串授权）一并去掉。会话工作台顶栏的额度保留——它紧挨着助手徽标，显示的就是那位助手自己的额度。

**修复**
- **agy 的只读档此前并不是 plan 模式。** 带 `--disable-slash-commands` 时 agy 会 warning 说 `--mode` 无效，问它处于什么模式也答不上来；不带该标志它才回答「规划模式」。只读之所以成立，只是因为 agy 默认档恰好不写文件——巧合，不是保证。该标志的唯一职责是拦住以 `/` 开头的用户文本被当成 agy 命令执行（Roster 认不出的 `/xxx` 会照常作为普通 prompt 发下去，所以风险是真的），因此现在只在 prompt 真可能被读成命令时才加。
- 通过 `/model` 换模型时没有像调音面板那样丢掉新模型不支持的推理强度。Codex 对不支持的档是静默收下再降级，于是设置看着生效、实际什么也没做。
- 等待审批期间 Codex 进程死掉，会把这一轮挂住最多一小时：等待循环只轮询取消标志，而整轮超时的看门狗设的是另一个标志，且等待期间没有人读 stdout。现在同时盯整轮超时和子进程，进程退出就结束这一轮并说明原因。
- 已不存在的助手会留在本地偏好里——存下来的 ID 只校验格式，不校验它还在不在登记表——于是 Gemini 移除后，上次用它的用户重开应用会看到一个已经没有的助手。
- 对话名额占满时，如果占着名额的是等待你批准的轮次，不再提示「稍后再试」：再等也不会好，那些审批需要你去处理。

## v1.3.2

### English

**Fixed**
- **Qwen and Gemini could never write at all.** Their write mode was registered as `auto_edit`, but the actual enum value is `auto-edit` in Qwen Code and `autoEdit` in Gemini CLI — an invalid value that the argument parser rejects outright, so every write turn failed before the model ran. The two also shared one mode table, which meant both were wrong at once; they are now separate. Qwen offers plan / auto-edit / yolo, each verified headless: `default` registers no write tools when there is nobody to approve, and `auto` hung past four minutes on two separate runs, so neither is offered. Gemini is not installed here, so only the value was corrected from its official source and no unverified mode was added.
- **agy failed on every single turn.** The prompt was passed as `-- <text>`, which agy refuses outright ("Attach the prompt to the flag"), so the process exited during argument parsing every time. It also never received `--add-dir`: agy binds to registered projects rather than the process working directory, so its file writes landed in `~/.gemini/antigravity-cli/scratch/` and never touched the user's project. Both are fixed and verified end to end.
- **OpenCode ran in Roster's own directory.** Asked to print its working directory, it answered with the parent process's — Roster's — rather than the selected project, and it wrote a file into the Roster repository during testing. Every OpenCode conversation was therefore reading and writing in whatever directory Roster was launched from. It is now given `--dir` explicitly. MiMo honours the process working directory, but is passed the same flag rather than relying on the two staying alike.
- **Grok could not resume a conversation after switching modes.** A sandbox profile is fixed when the session is created, and resuming under a different one is refused outright — `--fork-session` does not get around it, as the check runs before the fork. New sessions now pin the writable `workspace` profile and resumes omit `--sandbox` entirely, leaving `--permission-mode` to decide whether a given turn may write.
- **Codex quota did not appear in the header.** Codex reports per-model windows in addition to the account total, and the three segments together collapsed that flex cell to zero width. The header now shows only account-level windows, the detailed breakdown stays in the developer usage panel, and the cell has a width floor so an overlong value degrades to an ellipsis instead of vanishing.
- Reasoning effort is now filtered by the selected model. Codex accepts an unsupported level silently and downgrades it, so a level the current model does not have was simply ignored without saying so.
- Reset times beyond two days are given in days; a weekly window previously read as "about 156 hours 51 minutes".

**Added**
- **Codex 「请求批准」 with an approval prompt.** Verification showed this mode does not confirm each edit — ordinary work inside the workspace is never interrupted; it asks only when an action needs to leave the sandbox, such as reaching the network. The request appears above the composer with the reason and the exact command, and Allow once / Deny answer it. Because an approval blocks the whole turn, a project waiting on one is marked in the sidebar, raises a notice, and sends a desktop notification when the window is not in front; the run status says it is waiting on you rather than still working. The protocol's `acceptForSession` is not offered: its scope could not be pinned down in testing, and a permission control should not make a promise that cannot be verified.
- **Codex 「完全访问权限」**, its own `danger-full-access` tier. The default remains read-only, the mode is marked apart from ordinary write modes, and starting a turn in it is recorded in the log.
- **Grok 「始终批准」**, the Always-Approve entry from Grok's own Shift+Tab ring. It relaxes approvals only; the sandbox profile is unchanged, so it still cannot reach outside the project.
- Codex rate-limit figures pushed during a turn are stored, so refreshing the quota after a turn no longer starts a second `codex app-server`.

### 中文

**修复**
- **Qwen 与 Gemini 的写入档从来没能用过。** 档位表写的是 `auto_edit`，而实际取值在 Qwen Code 是 `auto-edit`、在 Gemini CLI 是 `autoEdit`——非法值会被参数解析直接拒，于是每一次写入轮在模型开跑之前就失败了。两家此前还共用同一张表，等于两边都错，现已拆开。Qwen 收 plan / auto-edit / yolo，每一档都无头实测过：`default` 在没人可批准时根本不注册写工具，`auto` 两次实测都四分钟以上不返回，均不收录。Gemini 本机未安装，只按官方源码把取值改对，不新增未经验证的档。
- **agy 每一轮都失败。** prompt 用 `-- <文本>` 传，而 agy 明确拒绝这种写法（"Attach the prompt to the flag"），进程在参数解析阶段就退出。它也从未收到 `--add-dir`：agy 绑定的是注册过的项目而不是进程工作目录，所以文件都写进了 `~/.gemini/antigravity-cli/scratch/`，碰不到用户项目。两处均已修复并端到端验证。
- **OpenCode 跑在 Roster 自己的目录里。** 让它打印工作目录，回答是父进程（Roster）的目录而不是所选项目，测试期间它还真往 Roster 仓库里写了文件。也就是说每一次 OpenCode 对话都在"Roster 被启动的那个目录"里读写。现在显式传 `--dir`。MiMo 实测认进程工作目录，但同样传这个参数，不把正确性押在两家行为保持一致上。
- **Grok 换档后无法续接。** 沙箱 profile 在会话创建时就固定，用另一个 profile 续接会被直接拒绝——`--fork-session` 也绕不过，因为检查发生在分叉之前。现在新会话固定使用可写的 `workspace` profile，续接一律不传 `--sandbox`，这一轮能不能写由 `--permission-mode` 决定。
- **Codex 额度在顶栏不显示。** Codex 除账号总额度外还按模型各报一份，三段拼在一起会把顶栏那一格挤成零宽。现在只显示账号级窗口，详细分档仍留在开发模式的用量面板；那一格另加了宽度下限，值过长时退化成省略号而不是整条消失。
- 推理强度按所选模型过滤。Codex 对不支持的档会静默收下并降级，此前选了当前模型没有的档，等于什么也没发生却毫无提示。
- 超过两天的重置时间改按天显示；周窗口此前会写成"约 156 小时 51 分后重置"。

**新增**
- **Codex「请求批准」及配套审批提示。** 实测这一档并不逐条确认修改——工作区内的正常读写不会打断你，只有动作需要越出沙箱（例如联网）时才问。请求会出现在输入框上方，带上理由和完整命令，由「允许一次 / 拒绝」答复。因为审批会挡住整轮，等待中的项目会在侧栏标记、弹出提示，窗口不在前台时还会发桌面通知，运行状态也会显示成在等你而不是仍在处理。协议里的 `acceptForSession` 没有放出来：测试中没能确定它的作用范围，而权限控件不该做一个无法验证的承诺。
- **Codex「完全访问权限」**，即它自己的 `danger-full-access` 档。默认档仍是只读，该档在界面上与普通写入档区分开，以该档启动的轮次会记入日志。
- **Grok「始终批准」**，取自 Grok 自己 Shift+Tab 环里的 Always-Approve。它只放开审批，不改动沙箱 profile，因此仍然改不到项目以外。
- Codex 在轮次中主动推送的限流数据会被留存，轮次结束刷新额度时不再另起一个 `codex app-server`。

## v1.3.1

### English

**Added**
- **A conversation now belongs to one assistant.** The assistant is shown as a badge in the header beside the project, not as a control in the composer — since it cannot be changed once the conversation starts, a greyed-out dropdown was the wrong shape for it. Before the first message the badge is clickable and opens the assistant picker; after that it is a plain label and **Handoff** sits next to it. Starting a new conversation asks which installed assistant to use, and once the conversation has begun the assistant is locked. Switching mid-thread was never really a switch — a session's ID, sandbox binding and history file belong to one CLI — and presenting it as a dropdown is what produced the mode and resume conflicts. To bring in another assistant there is now an explicit **Handoff**, which states that it opens a new conversation over there, carries the last 24 messages, and leaves the original session untouched.
- **The "allow writing" checkbox is gone.** It mapped a single yes/no onto seven CLIs with different permission systems, and the mapping was lossy — verification showed Grok's write path was broken twice over. In its place each assistant offers its own native modes (Claude: plan / acceptEdits / auto; Codex: read-only / workspace-write; and so on), listed by the backend, validated against a per-provider allowlist on start, and remembered per assistant. Modes that need a TTY to answer prompts are excluded because the workspace runs headless, and modes that bypass the sandbox or permission system entirely are never offered.
- **Model, reasoning effort and mode are now visible controls**, gathered into one button in the composer that reads out the current setup (`opus · high · 自动`) and opens a two-level menu — pick a row, pick a value. They were only reachable through `/model` and `/effort` before, which is no use to the people the conversation workspace is for. Each list still comes from the CLI itself, and the slash commands keep working.
- Mode options are labelled with each CLI's own value first (`plan · 只读计划`, `acceptEdits · 自动接受修改`), so what you pick is visibly the setting that CLI actually takes. Claude offers the three that differ in practice — plan, acceptEdits, auto; `manual` and `dontAsk` were checked headless and both merely refuse, so listing them would only blur the choice.
- Codex now offers its own named levels rather than raw sandbox values: **只读** and **帮我批准**, the latter routing approvals to Codex's own automatic review (`approvalPolicy: on-request` + `approvalsReviewer: auto_review`), verified against the app-server protocol. 「请求批准」 needs a human to answer and stays out until the approval UI exists; 「完全访问权限」 is a bypass tier and is never offered.
- **Fixed: Claude history could not be resumed in projects whose path contains non-ASCII characters.** Recent Claude versions encode every non-alphanumeric character in the project path as `-`, so `/杂项` becomes `---`, while Roster's own project-memory feature creates a directory using Roster's encoding. The lookup accepted that same-named but empty directory on name alone and never scanned further, so a project with real history reported "this session does not belong to the current project". It now prefers whichever directory actually holds sessions for that cwd, falling back to the name match only when no history exists anywhere.
- **Fixed: switching assistants could send another assistant's mode.** The mode list was global, so while the new assistant's list was still loading the previous one stayed selectable — picking then would store, say, Grok's `auto` under Codex and the turn was rejected on start. The list is now tagged with the assistant it belongs to, is cleared the moment the assistant changes, and a stored mode the current assistant does not have is treated as unset.
- **Fixed: Grok could not write at all.** Its `--sandbox` takes a profile name from `~/.grok/sandbox.toml`, not Codex's fixed enum, so the `workspace-write` value Roster passed made Grok refuse to start; and headless `acceptEdits` still emitted approval requests nobody could answer, ending as `User cancelled`. Write turns now use `auto` with the built-in `workspace` profile, verified end to end.
- Sessions in Recent conversations can be renamed. The alias is Roster's own layer — no CLI history file is touched — and renaming a session back to its original title drops the alias instead of storing a duplicate. The store is bounded at 500 entries and 80 characters per title, with invalid keys dropped on load.
- Recent conversations can be filtered by assistant when more than one has been used in the project; the chips carry counts and the filter hides itself when only one assistant is present.
- A first run with no projects gets three steps instead of a prompt it cannot act on, including the read-only default and where writing is granted.
- Very long replies start collapsed with a fade and an expand control that says roughly how long they are; expanding is remembered per message and streaming replies are never collapsed mid-flight.
- A failed turn now offers to retry it: the original message and its images go back into the composer, still waiting on your confirmation. The empty assistant bubble a failure used to leave behind is no longer rendered.
- The composer footer is less crowded: snippet management moved into the snippet picker as its own entry, and the send hint no longer repeats the model name that the assistant picker already shows.
- **Fixed: the header could show one assistant's quota next to another's name.** Opening a project auto-resumes its latest session, which can switch the assistant — but the quota had been fetched for the previous one and was never re-evaluated, so Claude's numbers sat beside Grok's badge. The reading now carries the assistant it belongs to and is dropped the moment that no longer matches, and opening a history refreshes the quota and mode list for the assistant it switches to. An assistant without a quota endpoint shows nothing at all.
- Rate-limit usage sits in the header right after the assistant badge — it is that assistant's property, so it belongs with its name, and the badge already says who it is, so the line just reads `5 小时 77% · 7 天 19%`. It stays quiet until it matters: it turns amber past 70% and red past 90%, adding the reset time only when it is close, and the composer says the quota is spent **before** you press Send instead of letting the CLI reject the turn. The quota also appears in the assistant badge's tooltip, so which assistant it belongs to is never ambiguous. Focusing the composer refreshes it when the reading is over a minute old — fresh when you need it, still not polling.
- The conversation sidebar shows the current assistant's rate-limit usage (Claude and Codex only, reusing the existing limit endpoints). It is fetched when the assistant or project changes and after a turn finishes, at most once every three minutes, and stays hidden when the assistant has no limit endpoint or the query fails.
- Typing `@` in the composer lists project files and inserts the project-relative path, so a request can point at an exact file without typing the path. The listing is produced in the backend from the saved project record — the frontend only sends the project ID — and the walk is bounded by depth, entry count, and result count, skips version-control, dependency, build, and hidden entries, and never follows a symlinked directory out of the project.
- Cmd/Ctrl+F searches inside the open conversation: matching messages are ringed, Enter and Shift+Enter step through them with a counter, and Esc closes and clears. Search never re-renders the Markdown, so long transcripts stay smooth.
- Stopping a turn no longer dead-ends: the notice offers to pick up where the reply stopped, filling the composer with a continuation so you still confirm before sending.
- Any conversation with content can be exported to Markdown from the Recent conversations header; the file holds only the readable transcript and is saved wherever the native dialog puts it.
- Images can now be attached by dragging them onto the composer or picking them with a button, not only by pasting. Dropped and picked files are read and validated in the backend by magic bytes, regular-file check, and an 8 MB limit; extensions are never trusted, and the four-image limit per message still applies. Drag and drop is ignored while Developer mode is on screen.
- A back-to-latest button appears over the transcript once new replies scroll out of view.
- The empty-state suggestions now follow the project: uncommitted changes, a missing project description, or recent commits each offer their own opener instead of three fixed lines.
- Keyboard shortcuts in the conversation workspace: Cmd/Ctrl+K focuses project search, Cmd/Ctrl+Shift+N starts a new conversation in the current project. Neither fires while Developer mode is on screen.
- The assistant picker is wider and carries the full model and effort in its tooltip, so long model names are no longer cut off.
- The rail's plan section is no longer Codex-only: Claude, Grok, agy, and Qwen surface their todo tool as processing steps, with the step text and a coarse status crossing the boundary and nothing of the raw tool input.
- After a turn run in a write-capable mode, the rail lists what actually changed on disk — file plus New / Modified / Deleted / Committed-or-reverted — diffed from Git before and after the turn rather than from what the CLI claimed. Git caps the listing at 20 files, and a truncated snapshot is labelled as partial.
**Tests**
- Frontend suite: 398 tests. Rust suite: 154 tests, adding the parallel-project run registry, incremental transcript rendering, message and code copy, dark-mode tokens, drag-and-drop and picked image validation, in-conversation search, project-file mentions with a bounded symlink-safe walk, the post-write change report, todo-driven plan events, retry after failure, history filtering and renaming, and first-run guidance.


### 中文

**新增**
- **一条对话固定属于一个助手。** 助手改为顶栏上项目名旁边的标识，而不是输入栏里的控件——既然开始后不能换，一个灰掉的下拉本来就是错的形状。发出第一条消息之前，点它可以换；之后它就只是个标识，「交接」紧挨在旁边。 开新对话时先问用哪个已安装的助手，对话一旦开始助手就锁定。中途"换助手"从来不是换——会话 ID、沙箱绑定和历史文件都属于某一家 CLI，把它做成下拉框正是模式错配和续接冲突的来源。要请另一位来接手，改用明确的**交接**：会说清楚它是在那边**新开一条**对话、带走最近 24 条正文，原会话保持不动。
- **去掉「允许修改项目」复选框。** 一个是非开关去映射七家各不相同的权限体系，本来就是有损的——实测证明 Grok 的写入路径是双重损坏的。改成每家列自己的原生模式（Claude：plan / acceptEdits / auto；Codex：read-only / workspace-write，其余同理），模式表由后端给出、启动时按 provider 白名单复核，并按助手分别记住。需要 TTY 应答的档不收（工作台是无头的，没人能应答），完全绕过沙箱或权限检查的档一律不提供。
- **模型、推理强度、模式变成看得见的控件**，收进输入框里同一个按钮：收起时显示当前配置（`opus · high · 自动`），展开分两层选——先点一行，再挑取值。以前只有 `/model`、`/effort` 能进，而对话模式的用户根本不会去打命令。各家的可选项仍然是从该 CLI 自己取的，斜杠命令照常可用。
- 模式选项以各家自己的取值打头（`plan · 只读计划`、`acceptEdits · 自动接受修改`），选的就是那家 CLI 真正接受的设置。Claude 列真正有区别的三档：plan、acceptEdits、auto；`manual` 与 `dontAsk` 实测在无头下都只是"拒绝"的变体，列出来只会让人分不清。
- Codex 改用它自己的档位名，而不是裸沙箱取值：**只读** 与 **帮我批准**——后者把审批交给 Codex 自己的自动审核（`approvalPolicy: on-request` + `approvalsReviewer: auto_review`），已对着 app-server 协议实测。「请求批准」需要人应答，做出审批界面之前不放出来；「完全访问权限」属绕过档，始终不提供。
- **修复：项目路径含中文时，Claude 历史无法续接。** Claude 新版把项目路径里每个非字母数字字符都编码成 `-`（`/杂项` → `---`），而 Roster 的项目记忆功能会按自己的编码建出一个同名目录。查找时只凭名字就认下了那个空目录、不再往下扫，于是明明有历史却报「这个 Claude 会话不属于当前项目」。现在优先认「里面真有这个 cwd 会话」的目录，只有哪里都没有历史时才退回名字匹配。
- **修复：换助手时可能把别家的模式发出去。** 模式表原来是全局的，新助手的表还在加载时旧表仍可选，这时改一下模式就会把比如 Grok 的 `auto` 存到 Codex 名下，启动时被拒。现在模式表带上它属于哪个助手，换助手瞬间失效，存着的档位如果当前助手没有就当作没选过。
- **修复：Grok 其实一直写不了。** 它的 `--sandbox` 收的是 `~/.grok/sandbox.toml` 里的 profile 名，不是 Codex 那种固定枚举，Roster 传的 `workspace-write` 会让 Grok 拒绝启动；而且无头下 `acceptEdits` 仍会发出没人能应答的审批请求，最终变成 `User cancelled`。写入轮改用 `auto` 配内建的 `workspace` profile，已端到端验证。
- 「最近对话」里的会话可以改名。别名是 Roster 自己的一层，不改任何 CLI 的历史文件；改回原标题等于清掉别名，不会存一条重复的。存储限 500 条、单条 80 字，加载时丢掉非法键。
- 项目里用过不止一个助手时，「最近对话」可以按助手筛选，筛选条带条数；只有一家时自动隐藏。
- 第一次打开、一个项目都没有时，空状态换成三步说明（含默认只读和在哪一步才放开写入），而不是一句用不上的提问。
- 特别长的回答默认收起，底部渐隐并给出「展开全部（约 N 千字）」；展开状态按消息记住，流式过程中不会中途折叠。
- 失败的一轮可以一键重试：原消息连同图片放回输入框，仍然由你确认后再发。失败留下的空助手气泡不再显示。
- 输入框底部不再那么挤：片段管理并进片段下拉，发送提示也不再重复助手选择器上已经写着的模型名。
- **修复：顶栏可能把一家的额度挂在另一家的名字旁边。** 点开项目会自动续接最近一条会话，这可能连带换掉助手，但额度是按上一家查的、之后没有重新判定，于是 Claude 的数字出现在 Grok 的徽标旁。现在额度带上它属于哪个助手，一旦对不上立刻作废；打开历史时也会按新助手重新取额度和模式表。没有额度接口的助手就什么都不显示。
- 限流用量放在顶栏、紧跟助手徽标——它是这家助手的属性，就该跟名字在一起；徽标已经写着是谁，所以这行只留 `5 小时 77% · 7 天 19%`。平时安静，接近上限才抢注意力：超过 70% 转暖色、超过 90% 转红并补上重置时间；额度打满时**在按下发送之前**就在输入区说清楚，而不是让 CLI 拒了才知道。额度同时挂在助手徽标的悬停说明里，「谁的额度」不会有歧义。聚焦输入框时，若数据超过一分钟会重新取一次——要新鲜，但仍然不轮询。
- 对话左栏显示当前助手的限流用量（只有 Claude 与 Codex 有，复用已有的限流接口）。切换助手、切换项目和一轮结束后才查，最快三分钟一次；助手没有限流接口或查询失败时安静地不显示。
- 输入框里打 `@` 会列出项目文件并插入项目内相对路径，指名道姓地让助手看某个文件，不用自己敲路径。清单由后端从已保存的项目记录生成（前端只传项目 ID），扫描的深度、条目数与返回数都有上限，跳过版本库、依赖、构建产物和隐藏项，并且不跟随目录符号链接走出项目。
- ⌘/Ctrl + F 在当前对话里搜索：命中的消息描边高亮，Enter / Shift + Enter 上下跳并显示第几处，Esc 关闭并清除。搜索不重新渲染 Markdown，长对话不会因此卡顿。
- 停止不再是死路：提示条上给出「接着刚才继续」，把续写指令填进输入框，仍由你确认后发送。
- 有内容的对话可以从「最近对话」标题旁一键导出成 Markdown，文件里只有能读的正文，保存位置由原生对话框决定。
- 图片除了粘贴，现在还能直接拖进输入框，或用按钮从文件里选。拖入和选中的文件由后端按魔数、普通文件和 8MB 上限校验，不认扩展名；一条消息最多四张的限制不变。停在开发模式时不接管拖放。
- 新回复滚出视野时，消息区上方出现「回到最新」按钮。
- 空状态的快捷句跟着项目现场走：有未提交改动、缺项目说明、有最近提交各自给对应的开场句，不再永远是固定三句。
- 对话工作台快捷键：⌘/Ctrl + K 聚焦项目搜索，⌘/Ctrl + Shift + N 在当前项目开新对话；停在开发模式时都不触发。
- 助手选择器加宽，并在悬停提示里给出完整模型与推理强度，长模型名不再被截断。
- 右栏的「处理步骤」不再只有 Codex 有数据：Claude、Grok、agy 与 Qwen 的待办工具会转成处理步骤，只透出步骤文字和粗粒度状态，不带任何原始工具参数。
- 用会写入的模式跑完一轮后，右栏列出磁盘上真正变化的文件，并标注新增 / 修改 / 删除 / 已提交或还原。清单来自本轮前后的 Git 对比，而不是 CLI 自己的说法；Git 最多返回 20 个文件，快照被截断时会明确标为部分。

**测试**
- 前端 398 项、Rust 154 项；新增多项目并行运行登记、消息节点复用、消息与代码复制、深色令牌、拖入与选中图片校验、对话内搜索、`@` 项目文件的有界安全扫描、写入轮改动清单、待办转处理步骤、失败重试、历史筛选与改名，以及首次使用引导。

## v1.3.0

### English

**Added**
- Added a default conversation workspace for non-developers with structured adapters for all eight locally installed assistants: Claude, Grok, Codex, OpenCode, Gemini, agy, Qwen, and MiMo Code.
- Combined all eight registered CLIs into one recent-session timeline with source badges, project-scoped preview/delete, same-provider resume, and cross-provider takeover that carries filtered conversation context without reusing incompatible session IDs.
- Brought high-frequency Developer-mode context into the conversation workspace: Git/project context, folder open and refresh, and prompt snippets.
- Added an explicit Developer mode switch that preserves the existing terminal, file, Git, multi-CLI handoff, collaboration, companion web, and game workflows.
- The conversation composer accepts pasted images (PNG/JPEG/GIF/WebP, up to 4 per message, 8 MB each) with thumbnail previews and per-image removal. Images are saved to a bounded paste directory under the app data folder and handed to the assistant as local file paths to read; Gemini receives native `@path` references instead. Thumbnails and in-message images open a full-screen preview; Esc or clicking the mask closes it.
- The conversation workspace can create projects without leaving it: a permanent “+” next to the Projects title opens a lightweight dialog with folder picker, name (auto-filled from the folder), and group input suggested from existing groups; new group names create groups on the fly.
- Every project keeps its own conversation, draft, and running turn, so a turn started in one project keeps streaming while you read or type in another. The project list marks running projects with a pulse dot, and up to four turns run in parallel, matching the backend cap.
- The run status shows live elapsed time while a turn runs and the total duration when it ends. A desktop notification arrives when the result lands in a background project, an unfocused window, or while Developer mode is on screen; the foreground conversation stays undisturbed.
- Each message exposes hover actions — copy for any message, plus “ask again” to drop a user message back into the composer without overwriting a draft — and every fenced code block gets its own copy button.

**Changed**
- Historical conversations now use a dedicated, bounded transcript reader instead of the 24-message cross-CLI handoff summary. Validated embedded screenshots are restored, and project-local image/video links render with type and path checks.
- Selecting a conversation-mode project resumes that project’s most recent CLI session; a blank chat is used only when the project has no history, or after New chat. The left-sidebar New chat CTA was removed; a quiet control now appears next to Recent conversations once a session is open.
- Assistant Markdown no longer preserves HTML source newlines as extra blank lines; list items, headings, and paragraphs use compact spacing. User bubbles still keep typed line breaks.
- Removed the first-letter project tiles and per-message CLI letter avatars. Project rows keep name and path; assistant messages keep the CLI name.
- The conversation composer now offers per-CLI slash-command hints. `/model` switches the next-turn model, `/new` starts a blank chat, and TUI-only commands stay in Developer mode.
- Slash completion is discovered live from the current project: Grok via `inspect --json`, others by scanning that CLI’s skills/commands directories. The old hardcoded command table was removed.
- `/model` now opens a live model picker for the current CLI: Grok and agy use their `models` command, Claude uses `--help` aliases, Codex reads `~/.codex/models_cache.json`, and Gemini uses `models list` when installed.
- `/effort` lists live reasoning levels for Grok, Claude, agy, and Codex, and passes `--effort` or Codex `model_reasoning_effort` on the next turn.
- The transcript reuses the DOM node of every unchanged message, so streaming re-parses only the message being written; long sessions no longer stutter and local images/videos stop flickering or restarting on each frame.
- Project groups in the conversation sidebar start collapsed the first time they appear. The group holding the current project stays open, and expand/collapse choices persist for the session.
- The conversation workspace has a dark theme. Appearance follows the system by default and the sidebar footer cycles system → light → dark, stored per install and applied before the stylesheet so there is no white flash on launch. Dark only redefines the palette tokens — every conversation colour, including the eight CLI source badges, now comes from a token on `:root`, and native controls follow via `color-scheme`. Developer mode stays light for now.
- Handing a conversation to another assistant no longer sits behind a separate “Handoff” button that only reopened the assistant dropdown. Switching the assistant while a session is open now states the consequence right above the composer — who takes over from whom, that only the last 24 messages travel, and that the source session is left untouched — with one click to switch back.

**Removed**
- Removed the project-ideas feature from both Conversation and Developer modes; existing `ideas.json` data is left untouched on disk and is no longer read or written.

**Security / reliability**
- Conversation turns use each CLI's read-only/plan policy by default, with Codex `readOnly`, Claude safe mode/customization isolation, and Grok/Gemini/agy sandbox flags. Workspace writes require an explicit per-turn toggle that resets at the terminal state; extra approvals are never granted automatically. Third-party plugins, local configuration, and network behavior remain governed by that CLI rather than an OS-level Roster sandbox.
- The backend accepts only a static provider ID, resolves its registered executable from the validated current-process PATH first and a safely quoted, time-bounded login shell only as fallback, and never accepts an executable, argument list, or cwd from the frontend. It canonicalizes project paths, verifies resumed/handoff sessions against project history, bounds protocol/output resources, scopes events to the main WebView, and cleans up complete process trees on cancellation, timeout, error, and natural completion (Unix process groups and Windows Job Objects).
- Gemini stream UUIDs are resolved back to verified project session files before reuse; structured CLI errors stop immediately; long streamed Codex replies are preserved per message item; and Codex resolves only validated executables and closes App Server stdin before graceful cleanup. Conversation deletion resolves a saved project ID in the backend; project media is opened component-by-component without following symlinks on Unix and verified against the actual opened handle on Windows. Bursty metadata rendering is coalesced while terminal events remain immediate, and destructive actions use the application confirmation dialog supported by WKWebView.

**Tests**
- Frontend suite: 370 tests. Rust suite: 142 tests, including provider routing/command/parser coverage, bounded historical transcript and symlink-safe media validation, current-PATH-first bounded CLI lookup, live slash-command discovery, Grok/Claude/Codex/agy model and effort listing, long-transcript composer containment, project-scoped deletion, process-tree cleanup, Gemini session canonicalization, atomic start reservations, completion/timeout signaling, paste-image validation/saving/pruning with per-provider prompt hints, and a fake Codex App Server contract for start, resume, approvals, long streamed replies, stdin EOF, completion, and cancellation.

### 中文

**新增**
- 新增面向普通用户的默认对话工作台，接入本机已安装的全部 8 家助手：Claude、Grok、Codex、OpenCode、Gemini、agy、Qwen 与 MiMo Code。
- 8 家已登记 CLI 的最近会话合并为一条时间线，明确显示来源色标，支持按项目预览/删除、同 CLI 续接，以及携带过滤后对话上下文的跨 CLI 接手；不会混用不兼容的会话 ID。
- 把开发模式里的高频项目能力带入对话工作台：Git/项目现场、打开文件夹和刷新、Prompt 片段。
- 新增明确的开发模式切换，原有终端、文件、Git、多 CLI 交接、协作、伴生网页和游戏流程完整保留。
- 对话输入框支持粘贴图片（PNG/JPEG/GIF/WebP，每条消息最多 4 张、单张 8MB），带缩略图预览和逐张移除；图片保存到数据目录下的有界粘贴目录，以本机路径交给助手查看，Gemini 改用原生 `@路径` 引用。缩略图和消息内图片可点击全屏预览，Esc 或点遮罩关闭。
- 对话工作台可直接新建项目：「项目」标题旁常驻「＋」，轻量弹窗里选文件夹、名称默认用文件夹名、分组可从已有分组建议或填新分组即时创建，不再强制跳去开发模式。
- 每个项目保留自己的对话、草稿和运行中的轮次：一个项目在跑时可以自由切到别的项目查看或输入，两边互不覆盖。项目列表用脉冲圆点标出正在处理的项目，最多 4 个项目并行，与后端上限一致。
- 运行中状态条实时显示已用时间，结束后显示本轮用时。结果落在后台项目、窗口失焦或人停在开发模式时会发桌面通知；当前项目且窗口在前台时不打扰。
- 每条消息 hover 出现操作：任意消息可复制，用户消息还能「重新提问」放回输入框且不覆盖已有草稿；回答里的代码块各自带复制按钮。

**变更**
- 历史对话改用独立且有边界的正文读取，不再受跨 CLI 交接摘要的 24 条上限影响；可恢复经验证的内联截图，并在路径和文件类型校验后显示项目内图片/视频。
- 对话模式点选项目会续接该项目最近一条 CLI 历史；没有历史，或点了「新对话」，才进入空白对话。左侧栏常驻「新对话」已去掉，会话打开后才在右侧「最近对话」旁显示轻量入口。
- 助手 Markdown 不再把 HTML 源码换行画成大段空白；列表、标题和段落间距收紧。用户气泡仍保留手打换行。
- 去掉项目首字方块和消息里的 CLI 字母头像。项目行只保留名称和路径，助手消息只留 CLI 名称。
- 对话输入框按当前 CLI 提供斜杠命令提示。`/model` 切换下一轮模型，`/new` 开始空白对话；仅终端可用的命令仍留在开发模式。
- 斜杠补全改为按当前项目动态发现：Grok 走 `inspect --json`，其他 CLI 扫描各自 skills/commands 目录。已去掉写死的命令表。
- `/model` 会打开当前 CLI 的模型选择器：Grok / agy 走 `models`，Claude 解析 `--help` 别名，Codex 读本机 `models_cache.json`，Gemini 在已安装时走 `models list`。
- `/effort` 覆盖 Grok、Claude、agy、Codex 的实时推理强度，下一轮带上 `--effort` 或 Codex 的 `model_reasoning_effort`。
- 消息区改为复用未变化消息的 DOM 节点，流式只重新解析正在书写的那一条；长会话不再卡顿，项目内图片/视频也不会每帧重建导致闪烁或重播。
- 对话左侧的项目分组第一次出现时默认折叠；当前项目所在的分组保持展开，用户自己的展开/收起在本次会话内保留。
- 对话工作台支持深色。默认跟随系统，左下角「外观」按钮在跟随系统 → 浅色 → 深色之间切换，选择持久保存并在样式表之前生效，启动不会闪白。深色只重定义配色令牌——对话区所有颜色（含 8 家 CLI 来源色标）都改为 `:root` 上的令牌，原生控件通过 `color-scheme` 跟随。开发模式暂时仍是浅色。
- 跨 CLI 交接不再依赖一个「点了只会重新弹开助手下拉」的「交接」按钮。会话打开时切换助手，输入框上方直接说明后果：谁接手谁、只带最近 24 条正文、来源会话保持不动，并可一键改回原助手。

**移除**
- 移除项目想法功能（对话模式与开发模式）；磁盘上已有的 `ideas.json` 数据原样保留，应用不再读写。

**安全 / 稳定性**
- 对话每轮默认使用各 CLI 的只读/计划策略：Codex 使用 `readOnly`，Claude 使用 safe mode 并隔离自定义扩展/MCP，Grok、Gemini 与 agy 启用各自 sandbox；只有本轮明确勾选后才允许写项目，进入终态立即复位。额外交互审批不会自动放行；第三方 CLI 的插件、本机配置和联网行为仍由其自身控制，并非 Roster 提供的系统级隔离。
- 后端只接受静态登记的 provider ID，优先从经校验的当前进程 PATH 解析登记命令，只在未命中时才用安全引用且有超时边界的登录壳兜底，不接受前端传入可执行文件、参数或 cwd；同时规范化项目路径、复核续接/交接会话归属、限制协议与回复资源、只向主 WebView 发事件，并在取消、超时、错误或自然完成时回收整棵进程树（Unix 进程组 / Windows Job Object）。
- Gemini 流式 UUID 会在续接前解析回已验证的项目会话文件；CLI 结构化错误会立即停止；Codex 长流式回复按消息项保留，并且只运行已验证的可执行文件、正常完成时先关闭 App Server stdin 再清理。对话删除由后端解析已保存项目 ID；Unix 下项目媒体逐级安全打开且不跟随符号链接，Windows 下按实际打开句柄复核路径。高频元数据合并渲染但终态仍立即呈现，删除统一使用 WKWebView 可用的应用内确认弹窗。

**测试**
- 前端 370 项、Rust 142 项；新增多 CLI 路由、命令与结构化解析、有界历史正文与符号链接安全媒体验证、当前 PATH 优先的有界命令定位、Grok/Claude/Codex/agy 模型与推理强度解析、长会话输入区布局边界、项目范围删除、进程树回收、Gemini 会话归一化、启动原子占位及完成/超时信号覆盖、粘贴图片校验/保存/清理与按 CLI 的图片提示，并保留 fake Codex App Server 对新建、续接、审批、长流式回复、stdin EOF、完成与取消协议的验证。

## v1.2.24

### English

**Added**
- Added per-project ideas inside the terminal: capture multiple rough thoughts, edit or archive them, and place a mature idea into the active same-project CLI input without pressing Enter.
- Expanded cross-CLI handoff to every registered CLI: any running Claude, Grok, Codex, OpenCode, Gemini, agy, Qwen, or MiMo Code tab can hand its latest project conversation to any other installed CLI while preserving the source session.

**Changed / Removed**
- Removed the global Requirements sidebar and its `requirements.json` model. Project ideas now use the isolated `ProjectIdea` model in `ideas.json`; ideas left by a removed project can be explicitly reassigned.
- Hardened idea persistence with single-flight UI mutations, executable rollback coverage, project/session revalidation, bounded backend input, duplicate-ID rejection, startup validation with recoverable bad-file backups, symlink/special-file rejection, and randomized atomic temporary files.
- Project cards and Collaborate now show only CLIs detected on the local machine, force-refresh availability when the window regains focus or Collaborate opens, and never treat a failed probe as “all installed.”
- Fixed project-idea capacity checks so every successfully saved UTF-8 JSON file remains readable after restart. Handoff now locks its modal to the active operation, validates edited drafts by UTF-8 bytes, and rejects oversized Gemini/Grok JSON before parsing.
- Fixed the handoff toolbar action being disabled by a stale or failed background CLI probe; clicking it now performs the authoritative fresh probe before showing installed targets.

**Tests**
- Frontend suite: 294 tests. Rust suite: 71 tests, plus Debug App visual verification of the project ideas and handoff flows.

### 中文

**新增**
- 终端内新增按项目隔离的「想法」：可记录多条未成形念头、持续编辑或归档，成熟后放入当前项目的 CLI 输入框且不自动回车。
- 跨 CLI 交接扩展到全部已登记工具：运行中的 Claude、Grok、Codex、OpenCode、Gemini、agy、Qwen 或 MiMo Code 都能把当前项目最新会话交给任意另一家已安装 CLI，来源会话保持不动。

**变更 / 移除**
- 移除全局「需求清单」侧栏及 `requirements.json` 模型；项目想法改用独立 `ProjectIdea` / `ideas.json`，项目删除后留下的想法可逐条明确迁入。
- 想法持久化增加单事务 UI 写入与可执行回滚覆盖、项目/会话二次校验、后端容量边界、重复 ID 拒绝、启动校验与可恢复坏文件备份、符号链接/特殊文件拒绝，以及随机原子临时文件。
- 项目卡片与「开协作」现在只显示本机探测到的 CLI；窗口重新聚焦或打开协作时强制刷新，探测失败也不再误判成“全部已安装”。
- 修复项目想法容量按字符/字节计算不一致导致保存后重启无法读回；交接进行中锁定当前操作，编辑稿按 UTF-8 字节校验，Gemini/Grok 超限 JSON 在解析前拒绝。
- 修复交接按钮会被过期或失败的后台 CLI 探测错误禁用；现在点击后再执行权威的实时探测并展示已安装目标。

**测试**
- 前端 294 项、Rust 71 项，并用独立 Debug App 完成项目想法与交接流程的真机视觉验收。

## v1.2.23

### English

**Added**
- Added Qwen and MiMo Code project history, including listing, search, preview, project-scoped deletion, recent-session restore, and explicit session resume.
- Collaborate now lets users choose one installed CLI as the brain and one or more installed CLIs as workers, and remembers the last successful combination.

**Improved / Fixed**
- Collaboration startup is transactional: it uses fresh, explicitly bound terminals and restores the previous shared files and layout if terminal launch, file commit, or final liveness validation fails.
- Fixed stale project selection during concurrent CLI probes and cleaned up collaboration state when the brain or workers exit.
- Hardened `.vibe/orchestra` access against symlink and hard-link traversal, including intermediate directories and `.gitignore`.

**Tests**
- Frontend suite: 266 tests. Rust suite: 64 tests, with strict Clippy and changed-source formatting checks.

### 中文

**新增**
- 接入 Qwen 与 MiMo Code 项目历史：支持列表、搜索、预览、按项目隔离删除、续接最近会话及指定会话续接。
- 「开协作」支持从已安装 CLI 中单选一个大脑、多选一个或多个干活终端，并记住上次成功组合。

**改进 / 修复**
- 协作启动改为事务流程：始终新开并精确绑定本轮终端；终端启动、共享文件提交或最终存活检查失败时，恢复上一场共享文件与终端布局。
- 修复 CLI 并发探测导致项目串线，以及大脑或干活终端退出后的协作状态残留。
- 加固 `.vibe/orchestra` 文件边界，拒绝目标文件、中间目录和 `.gitignore` 的符号链接及多硬链接。

**测试**
- 前端 266 项、Rust 64 项，并通过严格 Clippy 与本次 Rust 源码格式检查。

## v1.2.22

### English

**Added**
- One-click CLI launch on project cards: a login-shell probe detects which registered AI CLIs (Claude / Grok / Codex / OpenCode / Gemini / agy) are installed and shows them as colored chips on each card. Clicking one focuses the running session for that project, or resumes the latest on-disk session when none is running.

**Changed**
- Slimmer card layout: the git branch badge sits next to the project name, paths render in full and adapt to the card width (leading part elided on overflow), and CLI chips share a single footer row. Terminal tabs opened from a card or the kit are named after the project instead of the tool / session title.
- The session rail opens at maximum height by default, and dragged heights now persist reliably across launches.

**Removed**
- The floating search-style launch menu; the card chips are now the single launch entry.

**Tests**
- Coverage for the CLI registry, install probe, and launch-focus/resume flow; rail height persistence regressions.

### 中文

**新增**
- 项目卡片底部一键打开 CLI：登录壳探测本机已装的登记 AI CLI（Claude / Grok / Codex / OpenCode / Gemini / agy），以色标显示在卡片上；点击先聚焦该项目运行中的会话，没有则续接最近一次磁盘会话。

**变更**
- 卡片布局收整：分支徽标并入标题行，路径不再固定截断成 `/.../xxx`，全路径随宽度自适应（溢出裁头保尾），色标在底行一行收尾；卡片与「开一套」打开的终端标签改用项目名。
- 会话条默认顶到最大高度；拖过的高度现在能可靠记住，不再每次启动被压小。

**移除**
- 无入口的搜索式启动菜单；卡片色标成为打开 CLI 的唯一入口。

**测试**
- 登记表、安装探测、点击聚焦/续接的回归测试；会话条高度持久化测试。

## v1.2.21

### English

**Added**
- The terminal file tree now has a compact session rail under the files: running AI tabs for the current project first, then recent on-disk sessions. Click a running row to focus it; click a history row to resume. Search, preview, and delete stay on the project card. The rail height is resizable and can be collapsed on its own.

**Changed**
- The usage panel dropped the OpenCode tab. Codex now reads ChatGPT rate-limit windows from the official `codex app-server` `account/rateLimits/read` RPC (same % + reset countdown as Claude), instead of the slow `ccusage` weekly cost scan. Window labels follow the server duration, so a weekly-only Pro bucket is not forced into a fake 5-hour row.

**Tests**
- Added coverage for rail ordering, resume-vs-focus actions, height/hidden fallbacks, in-flight loading, and the tree/rail wiring.
- Added usage-panel wiring tests (Claude/Codex only, no OpenCode, no `ccusage`) and Codex rate-limit JSON parsing (weekly-only, 5h+7d, named extra buckets).

### 中文

**新增**
- 终端文件树下方增加细会话条：先列当前项目正在跑的 AI 标签，再列最近磁盘会话。点进行中的一行聚焦，点历史一行续接。搜索、预览、删除仍在项目卡片。会话条可拖高度，也可单独收起。

**变更**
- 用量面板去掉 OpenCode 标签。Codex 改为走官方 `codex app-server` 的 `account/rateLimits/read`（百分比 + 重置倒计时，和 Claude 一样），不再用慢的 `ccusage` 周花费。窗口标题按服务端时长显示，只有周窗口时不会硬画一条假的 5 小时。

**测试**
- 新增会话条排序、聚焦/续接动作、高度与收起回退、加载中不画成空，以及文件树接线的回归测试。
- 新增用量面板接线测试（只留 Claude/Codex、去掉 OpenCode 和 `ccusage`），以及 Codex 限流 JSON 解析（仅周窗口、5h+7d、具名额外桶）。

## v1.2.20

### English

**Improved**
- Replaced the generic `<>` mark with a name-tag **R** icon (sidebar, Dock, tray, `.icns` / `.ico`).
- Chrome type is larger by default (16px body). The terminal toolbar **Aa** menu sets chrome Standard / Large and the terminal size (`⌘+/-` still works).
- Removed the redundant **项目管理** header title and breadcrumb. Search sits on the left; action buttons stay on the right.

**Tests**
- Added coverage for chrome Standard / Large normalization, storage fallback, and the toolbar **Aa** menu wiring.

### 中文

**改进**
- 应用图标从通用 `<>` 换成名牌 **R**（侧栏、Dock、托盘、`.icns` / `.ico`）。
- 工作台默认字号加大（正文 16px）。终端顶栏 **Aa** 可调界面标准 / 偏大和终端字号（`⌘+/-` 仍可用）。
- 去掉顶栏重复的「项目管理」标题和面包屑。搜索靠左，操作按钮仍在右侧。

**测试**
- 新增界面字号标准 / 偏大归一化、存储失败回退，以及顶栏 **Aa** 菜单接线的回归测试。

## v1.2.19

### English

**Changed**
- The app is now **Roster**. Window title, sidebar, tray, DMG/app bundle, crate, npm package, and bundle id (`com.lucky.roster`) all use the new name.
- Data lives in `~/.roster/` (backups in `~/.roster-backups/`). The first launch copies `~/.vibe-coding-manage/` and the older Application Support directory if they still exist. Old folders are kept as a fallback.

**Tests**
- Added a config check that the product name, identifier, crate, and sidebar all say Roster.

### 中文

**变更**
- 产品更名为 **Roster**。窗口标题、侧栏、托盘、DMG/应用包、crate、npm 包名和 bundle id（`com.lucky.roster`）一并更换。
- 数据目录改为 `~/.roster/`（备份在 `~/.roster-backups/`）。首次启动会从 `~/.vibe-coding-manage/` 和更早的 Application Support 目录拷过来，旧目录保留作回退。

**测试**
- 新增产品名、identifier、crate 和侧栏都指向 Roster 的配置检查。

## v1.2.18

### English

**Added**
- A header **Proxy** switch applies `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` to newly started terminals so Claude, Codex, and Grok can use a local Clash/Surge port without TUN. SOCKS URLs go only to `ALL_PROXY`. Settings persist in `~/.vibe-coding-manage/proxy-settings.json`.

**Improved / Fixed**
- After the login shell finishes, the terminal sources a 0600 `proxy-env.sh` so `.zshrc` cannot wipe the app proxy. The header tooltip redacts credentials. Turning the switch off no longer clears inherited process environment.

**Tests**
- Added coverage for proxy URL normalization, SOCKS vs HTTP env assignment, and the header switch wiring.

### 中文

**新增**
- 顶栏 **代理** 开关：打开后新启动的终端带上 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`，Claude / Codex / Grok 可走 Clash、Surge 本地端口，不必开 TUN。`socks5://` 只写入 `ALL_PROXY`。设置保存在 `~/.vibe-coding-manage/proxy-settings.json`。

**改进 / 修复**
- 登录壳跑完后再 source 0600 的 `proxy-env.sh`，避免 `.zshrc` 冲掉代理。顶栏 tooltip 会隐藏账号密码。关掉开关不会清掉进程里原来的代理环境。

**测试**
- 新增代理地址规范化、SOCKS/HTTP 环境变量分配，以及顶栏开关接线的回归测试。

## v1.2.17

### English

**Added**
- Project cards can expand each CLI's on-disk history (Claude, Codex, Grok, OpenCode, Gemini, agy), with search, preview, delete, and a **running** badge that only matches an explicit resume/`--continue`/`resume --last` command.
- **Open a set** launches Claude + Codex + Grok in a three-pane main layout, reusing already-running tabs for that project.
- **Collaborate** opens a conductor bar: one brain plans into `.vibe/orchestra/plan.md`, the other two implement. Collaborate always starts fresh terminals; it does not inject into an in-progress chat.
- Optional **Unify memory to Claude** mounts a project `.memory` symlink to the Claude project memory store. It stays off until opted in, and never auto-creates `CLAUDE.md` / `AGENTS.md`.
- Terminal layouts now include a **main** arrangement (large left pane + two stacked right panes). Fewer visible sessions collapse instead of leaving empty holes.

**Improved / Fixed**
- History delete stays inside the current project, rejects path escape, atomically rewrites the shared agy history log, and filters Claude sessions by jsonl `cwd` when encoded directories collide.

**Tests**
- Added coverage for history search/running-tab matching, preview/delete path boundaries, Claude cwd collisions, optional memory unify, and orchestra roles/file allowlists.

### 中文

**新增**
- 项目卡片可展开各家 CLI 磁盘历史（Claude、Codex、Grok、OpenCode、Gemini、agy），支持搜索、预览、删除；**运行中**只对齐明确的续接 / `--continue` / `resume --last`，不会把「开一套」的裸启动误标成最新历史。
- **开一套**同时打开 Claude + Codex + Grok 主从三窗，并复用该项目已在跑的标签。
- **开协作**提供指挥条：一个大脑把计划写入 `.vibe/orchestra/plan.md`，另外两个动手。协作一律新开终端，不会把提示打进正在进行的对话。
- 可选 **统一记忆到 Claude**：把项目 `.memory` 链到 Claude 项目记忆目录。默认关闭，且不会自动创建 `CLAUDE.md` / `AGENTS.md`。
- 终端布局新增**主从**（左主窗 + 右上右下）；可见会话不足时收拢，不留空位。

**改进 / 修复**
- 历史删除只动当前项目、拒绝路径穿越；agy 共享日志原子替换；Claude 编码目录撞名时按 jsonl `cwd` 过滤。

**测试**
- 新增历史搜索/运行中对齐、预览删除边界、Claude cwd 撞名、可选记忆统一，以及协作角色与文件白名单的回归测试。

## v1.2.16

### English

**Added**
- The project-card launch menu now includes **Grok** (`grok`). Restored Grok tabs append `--continue` so the CLI resumes the most recent session in that directory.
- On macOS, a native `NSEvent` monitor forwards Escape into the focused terminal so vim, less, and Claude Code can receive `\x1b`. Open overlays still consume Escape first.

**Tests**
- Added coverage for native Escape forwarding, Grok session restore, and the Grok launch-menu entry.

### 中文

**新增**
- 项目卡片启动菜单新增 **Grok**（`grok`）。恢复 Grok 标签时会追加 `--continue`，按该目录续接最近一次会话。
- macOS 上通过原生 `NSEvent` 监听把 ESC 转发给当前终端，vim / less / Claude Code 可以收到 `\x1b`。已打开的弹窗和菜单仍优先消费 ESC。

**测试**
- 新增原生 ESC 转发、Grok 会话续接和启动菜单入口的回归测试。

## v1.2.15

### English

**Added**
- Terminal sessions can now be arranged as a single pane, side-by-side panes, stacked panes, or a four-pane grid. Sessions can be selected or moved between panes, and splitters resize visible panes while background sessions continue running.
- File previews and the built-in text editor now show synchronized line numbers for LF, CRLF, and CR content.
- The file-tree context menu can insert a safely quoted command for a `.sh` file into the active terminal, with Bash availability checked before use.

**Improved / Fixed**
- Dragged files and folders are routed to the terminal pane under the pointer, and visible terminals are resized with throttled fitting after layout, font, and display-scale changes.
- Concurrent terminal-close requests are deduplicated so pane and tab state stay consistent with backend session cleanup.

**Tests**
- Added regression coverage for terminal pane layout and runtime behavior, concurrent session closing, line-number generation, and shell-script command quoting and preview races.

### 中文

**新增**
- 终端会话现支持单窗、左右分屏、上下分屏和四宫格布局；可在窗格间选择或移动会话，拖动分隔线调整可见窗格大小，后台会话继续运行。
- 文件预览和内置文本编辑器新增同步行号，兼容 LF、CRLF 与 CR 换行。
- 文件树右键菜单可将 `.sh` 文件的安全转义运行命令填入当前终端，并在使用前检查 Bash 是否可用。

**改进 / 修复**
- 拖入的文件和文件夹会写入指针所在的终端窗格；布局、字号和显示缩放变化后，对可见终端进行限频尺寸适配。
- 去重并发的终端关闭请求，确保窗格、标签状态与后端会话清理保持一致。

**测试**
- 新增终端窗格布局与运行时、并发会话关闭、行号生成，以及 Shell 脚本命令转义与预览竞态的回归测试。

## v1.2.14

### English

**Fixed**
- The macOS red close button and `Cmd+Q` now exit correctly while still requiring confirmation before discarding unsaved file edits.
- File previews now reliably replace the terminal even while its WebGL renderer is actively repainting, preventing a selected file from leaving terminal output visually stuck on top.
- Keystrokes entered while a terminal session is starting are buffered and replayed in order after the startup command. Duplicate or invalid terminal session IDs are rejected, and failed session creation cleans up child processes.
- Legacy-data migration writes its completion marker only after every required copy succeeds; failed migrations keep using the legacy directory and retry on the next launch.

**Hardened**
- Daily snapshots and pre-overwrite backups are now active, and failed disk writes no longer mutate in-memory project, server, snippet, or requirement data.
- Image, PDF, and terminal-theme reads use bounded file handles to prevent oversized or changing files from causing unbounded memory use.
- Remote-terminal WebSocket frames and input are bounded, with blocking PTY writes moved off asynchronous workers.

**Tests**
- Added regression coverage for exit guards, terminal startup input ordering, migration retries, bounded binary reads, terminal ID reuse, and data backups.

### 中文

**修复**
- macOS 左上角红色关闭按钮和 `Cmd+Q` 现可正常退出，同时继续保护尚未保存的文件修改，放弃修改前必须确认。
- 文件预览在 WebGL 终端持续重绘时也会稳定显示，避免文件已选中但终端输出仍卡在预览层上方。
- 终端创建期间的键入会先缓存，并在启动命令之后按顺序发送；重复或非法会话 ID 会被拒绝，创建失败时会清理子进程。
- 旧数据迁移仅在全部所需文件复制成功后写完成标记；迁移失败时继续使用旧目录，并在下次启动重试。

**安全加固**
- 每日快照和覆盖前备份正式生效；磁盘写入失败时不再提前修改内存中的项目、服务器、片段或需求数据。
- 图片、PDF 和终端主题图片均通过同一文件句柄进行有界读取，避免超大或变化中的文件导致无界内存占用。
- 限制远程终端 WebSocket 帧及输入大小，并将阻塞的 PTY 写入移出异步工作线程。

**测试**
- 新增退出保护、终端启动输入顺序、迁移重试、有界二进制读取、终端 ID 重用和数据备份的回归测试。

## v1.2.13

### English

**Added**
- **Workspace modes**: Normal, Relax (HTTPS / localhost companion WebView), and Entertainment (Tetris / 2048).
- **Moonlit Brocade** terminal theme with layered character animation on the built-in GuoFeng artwork.
- OpenCode session restore now appends `--continue`.

**Changed**
- App data moved to `~/.vibe-coding-manage/` so cleaner apps are less likely to delete it. The first launch migrates the legacy Application Support directory.

### 中文

**新增**
- **工作区模式**：普通 / 轻松（HTTPS 或 localhost 伴生网页）/ 娱乐（俄罗斯方块 / 2048）。
- 终端主题新增中国风 **黛月华裳**，并在内置原画上叠加分层人物动效。
- OpenCode 会话恢复会追加 `--continue`。

**变更**
- 数据目录改到 `~/.vibe-coding-manage/`，降低清理软件误删概率。首次启动会迁移旧的 Application Support 目录。

## v1.2.12

### English

**Added**
- **Built-in file editing**: code, configuration, Markdown, CSV, and ordinary UTF-8 text files can now be edited directly from the terminal file preview. The editor includes syntax-aware preview, Tab/Shift+Tab indentation, position and encoding metadata, and `⌘/Ctrl + S` saving.

**Changed**
- Saves preserve UTF-8 BOM, LF/CRLF/CR line endings, permissions, ACLs, extended attributes, and supported platform metadata. Mixed-line-ending files remain preview-only to avoid rewriting their format.

**Fixed / Hardened**
- Typing while a save is in flight no longer loses newer edits. Unsaved changes now block file/session switches, window close, system quit, and tray quit until explicitly discarded.
- Text reads are bounded to 1 MB and scan the full loaded content for NUL bytes. Binary, invalid UTF-8, read-only, mixed-line-ending, and oversized files are handled safely.
- Same-directory atomic replacement and best-effort external-change checks reduce partial writes and accidental overwrites; the limitation of the unavoidable final concurrent-write window is documented.

**Tests**
- Added frontend save-state/line-ending tests and backend coverage for BOM/line endings, conflicts, late NUL bytes, oversized and invalid UTF-8 files, and extended-attribute preservation.

### 中文

**新增**
- **内置文件编辑**：终端文件预览现可直接编辑代码、配置、Markdown、CSV 和普通 UTF-8 文本；支持语法高亮预览、Tab/Shift+Tab 缩进、位置与编码状态，以及 `⌘/Ctrl + S` 保存。

**变更**
- 保存时保留 UTF-8 BOM、LF/CRLF/CR 换行、文件权限、ACL、扩展属性及平台支持的元数据。混合换行文件保持只读预览，避免整文件格式被重写。

**修复 / 加固**
- 保存请求进行中继续输入不再丢失新修改；未保存内容会拦截文件/会话切换、窗口关闭、系统退出和托盘退出，直到用户明确放弃。
- 文本读取限制为 1MB，并对已加载内容完整检测 NUL 字节；二进制、无效 UTF-8、只读、混合换行和超大文件均安全处理。
- 同目录原子替换与尽力外部冲突检测减少半截写入和误覆盖，并在文档中明确最终并发写入窗口无法完全消除。

**测试**
- 新增前端保存状态/换行测试，以及后端 BOM/换行、冲突、后置 NUL、超大文件、无效 UTF-8 和扩展属性保留测试。

## v1.2.11

### English

**Added**
- **Neon Rain terminal theme**: a new Image 2 background and icon with cool cyan/purple terminal colors, a right-aligned character, and a code-safe dark area. It ships as an editable/deletable preset and is also available in DIY themes.

**Changed**
- **Sakura is redesigned as Sakura Twilight**: a mature twilight illustration, deeper plum palette, improved text contrast, and a new icon replace the old bright-pink artwork while keeping the wand cursor and petal/heart click effects.
- Image-theme chrome now uses isolated Sakura, Neon, and neutral DIY styles instead of making every custom background inherit Sakura's pink UI.

**Fixed**
- **Claude context percentage uses the real context window**: the app resolves `CLAUDE_CODE_MAX_CONTEXT_TOKENS`, startup banners, `353k`/`1M` labels, and `/context` denominators before falling back to 200k.
- Legacy Sakura references migrate to the new assets without overwriting custom names or overlay settings. Failed DIY saves no longer mutate in-memory state, missing themes fall back to Default Dark, and theme deletion now asks for confirmation.

**Removed / Cleaned**
- Removed the obsolete Sakura background/icon and three unreferenced Vite starter SVGs. Full Rust Clippy now passes with warnings denied.

### 中文

**新增**
- **霓虹雨夜终端主题**：新增 Image 2 背景与图标，采用青紫冷色终端配色、人物右置和代码区深色留白；作为可编辑、可删除的预装主题提供，也可在 DIY 中选用。

**变更**
- **樱花主题重设计为「樱花暮色」**：用更成熟的暮色插画、深梅紫配色、更清晰的文字对比和新版图标替换旧高亮粉色素材，同时保留魔法棒光标及花瓣/爱心点击特效。
- 图片主题界面样式拆分为樱花、霓虹和中性 DIY 三套，不再让所有自定义背景继承樱花粉色界面。

**修复**
- **Claude 上下文占比使用真实窗口长度**：依次解析 `CLAUDE_CODE_MAX_CONTEXT_TOKENS`、启动横幅、`353k`/`1M` 标记和 `/context` 分母，最后才回退 200k。
- 旧樱花引用会迁移到新版素材且不覆盖自定义名称或遮罩设置；DIY 保存失败不再提前改坏内存状态；主题记录丢失时回退默认深色；删除主题增加二次确认。

**移除 / 清理**
- 删除旧樱花背景/图标和三个无引用的 Vite 模板 SVG；Rust 全量 Clippy 已可在拒绝警告模式下通过。

## v1.2.10

### English

**Fixed**
- **Third-party Claude API providers are no longer probed for usage support**: when `ANTHROPIC_BASE_URL` points away from Anthropic's official API, the app skips the usage request before reading credentials or starting `curl` and explains that the provider has not declared usage support.

### 中文

**修复**
- **不再探测第三方 Claude API 是否支持用量接口**：当 `ANTHROPIC_BASE_URL` 指向 Anthropic 官方地址之外时，应用会在读取凭据和启动 `curl` 之前直接跳过用量请求，并提示该服务未声明支持用量查询。

## v1.2.9

### English

**Fixed**
- **Claude rate-limit usage now follows the active Claude Code API configuration**: the app resolves `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` from the process environment first, then from `~/.claude/settings.json`. Custom base URLs correctly map to `/api/oauth/usage` (including configurations ending in `/v1`), while an unconfigured installation still uses Anthropic's official endpoint and Claude Code OAuth login.
- **Terminal tab names no longer collapse under status badges**: tabs size to their content instead of shrinking into unreadable labels. When they exceed the available width, the tab strip scrolls horizontally via trackpad or mouse wheel, and the active tab automatically scrolls into view.

**Security / Hardened**
- Claude Code OAuth login tokens are restricted to Anthropic's official endpoint. Custom API hosts must provide their own `ANTHROPIC_AUTH_TOKEN`, and usage caches are isolated per endpoint so switching providers cannot surface data from the previous source.

### 中文

**修复**
- **Claude 限流用量现会跟随 Claude Code 当前生效的 API 配置**：应用优先读取进程环境中的 `ANTHROPIC_BASE_URL` 和 `ANTHROPIC_AUTH_TOKEN`，再读取 `~/.claude/settings.json`。自定义基址会正确拼接 `/api/oauth/usage`（兼容末尾带 `/v1` 的配置）；未配置时仍使用 Anthropic 官方地址和 Claude Code OAuth 登录。
- **终端标签名不再被状态徽标挤没**：标签按内容自适应宽度，不再缩成无法辨认的短标签。一屏放不下时可通过触控板或鼠标滚轮横向滚动，激活标签会自动滚入可视区。

**安全 / 加固**
- Claude Code OAuth 登录 token 只允许发往 Anthropic 官方地址；自定义 API 地址必须提供配套的 `ANTHROPIC_AUTH_TOKEN`。用量缓存也按 API 地址隔离，切换服务源后不会误显示上一地址的数据。

## v1.2.8

### English

**Fixed**
- **Runaway `ccusage` processes could exhaust memory and freeze the whole machine**: every cache-miss usage query spawned its own `ccusage`/`npx`/`node` process tree, and each one loads the full local JSONL logs into memory — rapid refresh clicks or quick tab switches piled up half a dozen of them within the 90-second timeout. Usage queries now go through a global single-flight gate (at most one `ccusage` process tree at any moment; queued callers re-check the cache once the running one finishes), failures enter a 30-second cooldown instead of re-spawning on every click, and the panel ignores repeat clicks while a query is already in flight.

**Removed**
- The dead `claude_usage` backend command (the old ccusage 5-hour-window path; the panel stopped calling it in v1.2.7). Claude usage no longer touches `ccusage` at all — the Claude tab is a single rate-limit API call. Only the Codex / OpenCode weekly stats still use `ccusage`, now behind the guards above.

### 中文

**修复**
- **ccusage 进程堆积可致内存爆满、整机卡死**：此前缓存未命中的用量查询各自拉起一棵 `ccusage`/`npx`/`node` 进程树，每棵都把全量本地 JSONL 日志读进内存——连点刷新或快速切换标签，90 秒超时内能堆出成排进程。现在用量查询过全局单飞锁（任一时刻至多一棵 ccusage 进程树；排队的调用等它跑完后先重查缓存），失败进入 30 秒冷却期、不再每次点击都重新拉起进程，且面板在查询在途时忽略重复点击。

**移除**
- 后端残留的 `claude_usage` 命令（旧的 ccusage 5 小时窗口路径；面板自 v1.2.7 起已不再调用）。Claude 用量彻底不再碰 `ccusage`——Claude 标签只走一次限流接口调用。仅 Codex / OpenCode 周用量仍用 `ccusage`，且已加上述防护。

## v1.2.7

### English

**Added**
- **Terminal DIY theme customizer**: build your own kawaii terminal themes — swap the background art, adjust the dim overlay and tint, toggle click effects (hearts/petals), and save several. The theme menu now shows an illustrated icon per theme (custom themes preview their own background). Stored in `term-themes.json`.
- **Git branch badge on terminal tabs**: each terminal tab shows the current git branch of its working directory.
- **Scheduled snippet send**: a snippet can auto-send on a fixed interval.

**Changed**
- The signature **Sakura** theme is no longer a hard-coded built-in — it now ships as a pre-installed **editable and deletable** custom theme (built-ins are just color palettes now). Delete it and it stays gone.
- The usage countdown is aligned to the OAuth rate-limit window; the automatic "hello" on window reset was removed.

**Security / Hardened**
- **Mobile-remote**: the LAN terminal mirror now locks out PIN brute-forcing (exponential backoff after repeated wrong PINs) and compares the PIN in constant time. Closing the panel now **actually stops the server** — it clears the PIN, disconnects connected phones, and stops listening — instead of only hiding the UI while the listener and PIN stayed live for the app's whole lifetime.
- Fixed a toast-notification HTML-injection path (user-controlled snippet titles are now escaped).
- Group rename can be abandoned by clicking away (blur cancels instead of committing), since macOS swallows the Esc key.
- Terminal-theme saves are serialized so concurrent writes can't corrupt `term-themes.json`.

### 中文

**新增**
- **终端 DIY 主题定制器**：自己捏卡哇伊终端主题——换背景立绘、调遮罩浓度与色调、开关点击特效（爱心/花瓣），可存多套。主题菜单每项改用插画图标（自定义主题预览自己的背景）。数据存 `term-themes.json`。
- **终端标签 Git 分支徽标**：每个终端标签显示其工作目录当前的 git 分支。
- **片段定时发送**：片段可按固定间隔自动发送。

**变更**
- 招牌 **樱花** 主题不再硬编码为内置——改为**预装的可编辑、可删除**自定义主题（内置只保留纯配色方案）。删掉后不会再被种回来。
- 用量倒计时对齐 OAuth 限流窗口；移除窗口重置后的自动 hello。

**安全 / 加固**
- **手机远程**：局域网终端镜像现在会对 PIN 暴力枚举做锁定（连续错误后指数退避）并用定长比较。关闭面板现在**真正停止服务**——清空 PIN、断开已连接的手机、停止监听——而非只隐藏界面、让监听端口和 PIN 一直活到应用退出。
- 修复一处提示消息的 HTML 注入路径（用户可控的片段标题现已转义）。
- 分组重命名可点击别处放弃（失焦=取消而非提交），因为 macOS 会吞掉 Esc 键。
- 终端主题保存串行化，并发写入不会损坏 `term-themes.json`。

## v1.2.6

### English

**Added**
- **Requirements list**: a lightweight inbox for the stray feature ideas you jot down while coding. A "Requirements" entry in the sidebar (with an open-count badge) opens a quick-capture box — type and press Enter to save — plus To-do / Doing / Done filters, inline editing, priority, and optional project tagging. Stored in `requirements.json`.
- **Floating snippet quick-panel**: a collapsible card panel in the bottom-right of the terminal lists your snippets; a single click injects one **and presses Enter** (one-click send — no dropdown step, no manual Enter). Collapses to a small button; the state is remembered.
- **Global app log**: a built-in file log (`logs/app.log`, ~1 MB rotation) records startup, usage refreshes, ccusage/auto-hello, data writes, terminal/remote-server lifecycle, and uncaught front-end errors — never tokens or PINs. A tray **"Open log"** item opens it.

**Fixed**
- **Rate-limit usage froze / showed a stale value**: when the periodic refresh failed, the app silently kept showing an hours-old cached number as if it were current. Now the tray marks stale data (`⚠`), the panel shows "updated X min ago" plus the real failure reason, the usage request no longer swallows its error (it captures curl stderr + HTTP status), and `curl` is invoked by absolute path so a minimal launch PATH can't break it.

**Hardened**
- **Atomic data writes**: all data files (projects / servers / snippets / requirements) are now written via temp-file + rename, so a crash mid-write can no longer corrupt the whole file. A file that fails to parse on load is backed up to `*.bad` before falling back, instead of being silently overwritten.
- **Serialized saves**: rapid successive edits to snippets/requirements can no longer drop a just-added item due to out-of-order save responses.

### 中文

**新增**
- **需求清单**：写代码时随口冒出的碎片需求/想法，有个轻量收集箱。侧栏「需求清单」入口（带未完成角标）打开速记框——输入回车即存——外加 待办/进行中/已完成 过滤、行内编辑、优先级、可选关联项目。数据存 `requirements.json`。
- **片段快捷悬浮面板**：终端右下角可收起的卡片浮层列出你的片段；**单击一条 = 注入并自动回车**（一次点击直接发送，免开下拉、免手按回车）。可收成小按钮，状态记住。
- **全局应用日志**：内置文件日志（`logs/app.log`，约 1MB 滚动），记录启动、用量刷新、ccusage/自动 hello、数据写入、终端/手机服务生命周期、前端未捕获异常——绝不记 token/PIN。托盘新增**「打开日志」**。

**修复**
- **限流用量冻住 / 显示旧值**：之前定时刷新一旦失败，会静默地继续把几小时前的缓存当现值显示。现在：托盘对过期数据加 `⚠`、面板显示「X 分钟前更新」+ 真实失败原因、用量请求不再吞错误（抓 curl stderr + HTTP 状态码）、`curl` 用绝对路径调用以免精简 PATH 下找不到。

**加固**
- **数据原子写**：所有数据文件（项目/服务器/片段/需求）改为临时文件 + rename 写入，写入中途崩溃不会损坏整个文件。加载时解析失败的文件会先备份成 `*.bad` 再回退，而非静默覆盖。
- **保存串行化**：连续快速增改片段/需求时，不再因保存响应乱序而把刚加的项挤掉。

## v1.2.5

### English

**Added**
- **Session attention awareness**: the built-in terminal now detects when a session has been actively producing output and then goes quiet — i.e. an AI CLI (Claude/Codex/…) likely finished or is waiting for your input — and pings you. The tab shows an amber pulsing dot; if the window is unfocused or you're on another tab, you get a native desktop notification plus a chime. A bell icon in the terminal toolbar toggles notifications (on by default; the choice is remembered). One-shot prompt prints (a plain shell sitting idle) are filtered out so you only get pinged for real work. Exiting sessions notify too.
- **Git status badges on project cards**: each local project card now shows its current branch, working-tree changes (● tracked / + untracked), and ahead/behind counts vs upstream (↑/↓), or a green ✓ when clean and in sync. Scanned in the background (parallel `git status`), refreshed on launch and whenever the window regains focus.
- **Session restore**: the built-in terminal remembers your open tab layout (working dir + which CLI per tab). On the next launch it offers to restore them — re-launching each CLI in the same directory; Claude tabs come back with `--continue` to pick up the previous conversation.
- **Prompt/snippet library**: a new bookmark icon in the terminal toolbar opens a library of reusable prompts/commands; click one to inject it into the current terminal (text only, no auto-Enter, so you can review before sending — a blank terminal is opened first if none is active). A management dialog lets you add/edit/delete snippets, stored in `snippets.json` alongside your other data.
- **"Restore context" card**: each project card gets a history icon that opens a one-glance snapshot to help you pick up where you left off — git overview (branch / changes / ahead-behind), the 5 most recent commits, the changed-files list, the project's CLAUDE.md summary, and when you last launched a CLI there. Footer buttons jump straight back in (open terminal / open Claude).
- **Rate-limit usage (Claude)**: the Claude usage tab now shows your real 5-hour and 7-day limit utilization (% + reset countdown) — the same data as Claude Code's `/usage`, fetched from the official `api/oauth/usage` endpoint (token read from the macOS Keychain; first read prompts a Keychain authorization). It's cached 60s so it's near-instant, unlike ccusage. Codex/OpenCode have no equivalent limit API and keep their ccusage cost view.

- **Menu-bar usage tray**: a system-tray item shows your live Claude limit usage right in the macOS menu bar — `5h X% · 周 Y%` (refreshed every 60s from the OAuth usage data); its menu opens the app / refreshes / quits.
- **Context usage on terminal tabs**: Claude sessions now show an `NN%` badge on their tab — the current conversation's context-window fill. The window size is read from Claude Code's startup banner (`(1M context)`), so it's correct on both 1M and 200K plans without guessing; the fill comes from the session's transcript and reads 0 before the first turn.
- **Graceful Node-less degradation**: the rate-limit usage and context % are fully built-in (no Node needed). The cost stats / Codex / OpenCode views depend on `ccusage` (run via `npx`); when `npx` is absent the app now shows a friendly hint with a one-click "Install Node.js" button instead of a raw error, and the rate-limit usage keeps working.

**Fixed**
- **Usage panel "cannot run ccusage"**: the helper shell now runs as an interactive login shell (`-ilc`) so it inherits the full PATH (nvm's node/npx live in `.zshrc`, which non-interactive login shells skip); switched the npx fallback off `--prefer-offline` (the cached build was missing the darwin-arm64 native binary) to `ccusage@latest`; and JSON parsing now tolerates shell-startup noise on stdout.
- **Usage panel slowness**: ccusage cost/weekly results are now file-cached (60s for the 5-hour window, 10min for weekly; the background poller keeps the cache warm), so re-opening the panel is instant instead of re-running ccusage every time.

### 中文

**新增**
- **会话状态感知 + 通知**：内置终端现在能识别某会话"持续输出了一阵后突然安静"——即 AI CLI（Claude/Codex/…）可能跑完了或在等你输入——并提醒你。标签上出现琥珀色呼吸点；若窗口失焦或你正看着别的标签，会弹原生桌面通知 + 提示音。终端工具栏新增铃铛图标可开关提醒（默认开，选择会记住）。瞬时的提示符打印（空闲的普通 shell）已被过滤，只在真正干活时才提醒。会话退出也会通知。
- **项目卡片 Git 状态徽标**：每个本地项目卡片现在显示当前分支、工作区改动（● 已追踪 / + 未追踪）、相对上游的领先/落后提交数（↑/↓），干净且与上游同步时显示绿色 ✓。后台并行 `git status` 扫描，启动时及窗口重新聚焦时刷新。
- **会话恢复**：内置终端记住你打开的标签布局（每个标签的工作目录 + 所用 CLI）。下次启动时询问是否恢复——在同目录重新拉起对应 CLI；Claude 标签用 `--continue` 接上次对话。
- **Prompt/片段库**：终端工具栏新增书签图标，打开可复用的 Prompt/命令库；点一条即注入当前终端（仅文本、不自动回车，可先检查再发送；无活动终端会先开一个空白的）。管理弹窗可增删改片段，数据存于 `snippets.json`（与其他数据放一起）。
- **"恢复现场"卡片**：每个项目卡片新增历史图标，打开一张速览帮你接回上次的工作——git 概览（分支/改动/领先落后）、最近 5 条提交、改动文件列表、项目 CLAUDE.md 摘要、以及上次在该项目启动了哪个 CLI、多久前。底部按钮可一键接回（打开终端 / 打开 Claude）。
- **限流用量（Claude）**：Claude 用量 tab 现在显示真实的 5 小时 / 7 天限流使用率（百分比 + 重置倒计时）——和 Claude Code 的 `/usage` 同一数据源，调官方 `api/oauth/usage` 接口（token 从 macOS 钥匙串读，首次读取会弹钥匙串授权）。缓存 60 秒，几乎秒出，不像 ccusage 那么慢。Codex/OpenCode 没有对应限流 API，保留各自的 ccusage 花费视图。

- **菜单栏用量托盘**：系统托盘常驻显示 Claude 限流用量 `5h X% · 周 Y%`（每 60 秒按 OAuth 用量刷新）；菜单可打开应用 / 刷新 / 退出。
- **终端标签上下文用量**：Claude 会话的标签上显示 `NN%` 徽标——当前对话的上下文窗口占用。窗口大小从 Claude Code 启动横幅 `(1M context)` 读取，1M 和 200K 套餐都准、无需猜测；占用来自会话 transcript，新会话发第一句前为 0。
- **无 Node 优雅降级**：限流用量和上下文 % 完全内置（无需 Node）。花费统计 / Codex / OpenCode 依赖 `ccusage`（经 `npx` 运行）；没有 `npx` 时不再丢原始报错，而是显示友好提示 + 一键「去安装 Node.js」按钮，且限流用量照常工作。

**修复**
- **用量面板「无法运行 ccusage」**：辅助 shell 改用交互式登录（`-ilc`）以继承完整 PATH（nvm 的 node/npx 写在 `.zshrc`，非交互登录不加载）；npx 回退从 `--prefer-offline`（缓存版缺 darwin-arm64 原生二进制）改为 `ccusage@latest`；解析 JSON 时容忍 shell 启动噪声。
- **用量面板慢**：ccusage 的花费/周用量结果改为文件缓存（5 小时窗口 60 秒、周用量 10 分钟；后台 poller 预热），重开面板秒出，不再每次重跑 ccusage。

## v1.2.4

### English

**Added**
- **Claude usage panel** (5-hour window): a new clock icon in the terminal toolbar opens a panel showing the current 5-hour billing window — a live countdown to reset, cost so far + projected cost, burn rate ($/hr), total/output tokens, and the active models. Data comes from the community `ccusage` tool reading your local `~/.claude` logs; nothing is uploaded.
- **Auto-hello on window reset**: an optional toggle that, once your 5-hour window has reset / gone idle, automatically fires a tiny `claude -p hello` to immediately open a fresh window so the clock restarts when you want it. A "send hello now" button is also provided for manual triggering.

### 中文

**新增**
- **Claude 用量面板**（5 小时窗口）：终端工具栏新增时钟图标，打开后显示当前 5 小时计费窗口——实时倒计时、本窗口花费 + 预计花费、燃烧速率（美元/小时）、总/输出 token、活跃模型。数据来自社区工具 `ccusage` 读取本机 `~/.claude` 日志，不上传任何数据。
- **窗口重置后自动 hello**：可选开关，当 5 小时窗口重置 / 空闲后，自动发一句极小的 `claude -p hello` 立刻开新窗口，让计时从你想要的时刻重新开始；另有「立刻发一次 hello」按钮可手动触发。

## v1.2.3

### English

**Added**
- AI CLI launch menu now includes **Gemini** (`gemini`) and **agy** (`agy`), in addition to Claude / Codex / opencode. Each gets its own tab badge color (gemini purple, agy cyan).

**Fixed**
- Built-in terminal switched to the WebGL renderer, fixing selection "ghosting" — a blue block smearing across consecutive lines — when scrolling on a macOS trackpad. The default DOM renderer failed to reposition the selection layer on scroll. WebGL falls back to the default renderer gracefully when unavailable.

### 中文

**新增**
- AI CLI 启动菜单新增 **Gemini**（`gemini`）和 **agy**（`agy`），与 Claude / Codex / opencode 并列。各有独立 tab 色标（gemini 紫、agy 青）。

**修复**
- 内置终端改用 WebGL 渲染器，修复 macOS 触控板滚动时选区「ghosting」——一块蓝色高亮糊在连续多行上。默认 DOM 渲染器在滚动时没有重新定位选区层。WebGL 不可用时安全降级回默认渲染器。

## v1.2.2

### English

**Added**
- Rename a group inline: hover a group in the sidebar, click the pencil icon, edit the name, press Enter. All projects in that group are re-assigned in one batch (groups have no standalone entity — they aggregate from each project's `group` field).
- Close-terminal confirmation: closing a terminal tab now prompts first. If the session was started with an AI CLI (claude/codex/…), it reminds you to let the tool "update its memory" before closing, so context isn't lost.

**Changed**
- Title bar now shows the app version.
- Server management moved to the top of the sidebar; the redundant project count was removed.
- The confirm dialog was generalized (title / message / button text / danger style) and now supports multi-line messages.
- DMG installer now uses a "drag to Applications" layout.

**Fixed**
- Confirm dialogs were hidden behind the built-in terminal panel when it was open — their z-index is now raised above it.

### 中文

**新增**
- 分组就地重命名：在侧栏 hover 分组、点铅笔图标、改名后回车。组内所有项目一次性批量迁移（分组没有独立实体，靠各项目的 `group` 字段聚合）。
- 关闭终端前确认：关终端标签会先弹确认。若该会话起的是某个 AI CLI（claude/codex/…），会提醒你先让它「更新记忆」再关，避免上下文丢失。

**变更**
- 标题栏显示应用版本号。
- 服务器管理移到侧栏顶部；去掉冗余的项目数显示。
- 确认弹窗抽象为通用组件（标题 / 内容 / 按钮文案 / 危险样式），支持多行内容。
- DMG 安装界面改为「拖到 Applications」布局。

**修复**
- 内置终端面板打开时确认弹窗会被压在底下——已把弹窗层级提到终端之上。

## v1.2.1

### English

**Added**
- File tree: drag a file or folder onto the terminal to insert its path — handy for pointing an AI session at a specific directory.
- File tree right-click menu: **Open folder** (folder → open in system file manager; file → open its containing folder), **Insert path into terminal**, **Copy path**, **Move to Trash** (recoverable, with confirmation).
- File preview now supports more formats:
  - **Images** (png/jpg/gif/webp/svg/ico/avif) rendered on a checkerboard transparency background.
  - **PDF** rendered inline.
  - **Markdown** rendered as a formatted page, with a Source / Rendered toggle.
  - **CSV / TSV** rendered as a table, switchable back to source.

**Security**
- Markdown preview is sanitized with DOMPurify, and links open in the system browser instead of navigating the app — any untrusted file can be previewed safely.

### 中文

**新增**
- 文件树：把文件/文件夹拖到终端即可插入路径——跟 AI 对话时指定某个目录很方便。
- 文件树右键菜单：**打开文件夹**（文件夹 → 在系统文件管理器打开；文件 → 打开所在文件夹）、**插入路径到终端**、**复制路径**、**移到废纸篓**（可恢复，删除前有确认）。
- 文件预览支持更多格式：
  - **图片**（png/jpg/gif/webp/svg/ico/avif），棋盘格透明底。
  - **PDF** 内嵌渲染。
  - **Markdown** 渲染成排版页面，支持「源码 / 渲染」切换。
  - **CSV / TSV** 渲染成表格，可切回源码。

**安全**
- Markdown 预览经 DOMPurify 净化，链接走系统浏览器而非劫持应用导航——任意来源的文件都能安全预览。

## v1.2.0

### English

- Cross-platform: added **Windows x64 / ARM64** builds alongside macOS (Apple Silicon).
- Built-in terminal: color themes (Default Dark / Homebrew), font size shortcuts (`⌘/Ctrl +/-/0`, `⌘/Ctrl + wheel`), drag a file from the OS into the terminal to insert its path.
- Launch **Claude / Codex / opencode** from a project card, with a tool badge on the tab.
- File tree with lazy loading and read-only syntax-highlighted preview.

### 中文

- 跨平台：在 macOS（Apple Silicon）之外新增 **Windows x64 / ARM64** 构建。
- 内置终端：配色主题（默认深色 / Homebrew）、字号快捷键（`⌘/Ctrl +/-/0`、`⌘/Ctrl + 滚轮`）、从系统拖文件进终端插入路径。
- 项目卡片一键启动 **Claude / Codex / opencode**，标签上有工具色标。
- 文件树（懒加载）+ 只读语法高亮预览。
