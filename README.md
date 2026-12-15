<p align="center">
  <img src="src/assets/logo.png" width="128" height="128" alt="Roster">
</p>

<h1 align="center">Roster</h1>

<p align="center">
  <strong>English</strong> | <a href="README.zh-CN.md">中文</a> · <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">A desktop command center for multiple AI CLIs, built with Tauri v2.</p>

**v1.12.0** adds high-frequency sidebar and tab-bar shortcuts (one-click side-by-side splitting, clickable attention jump / `⌘J`, left-sidebar CLI quick launch, `⌘K` global project launch, middle-click close, top-tab context menu, and `⌘B` / `⌘[` / `⌘]`) and upgrades the theme system to full-workspace skinning with crisp native/I-beam cursors, 5 new built-in themes (including light **Warm Paper**), unified liquid-silk icons, and 2 distraction-free background themes (**Aurora Silk** & **Misty Pine**). See the [changelog](CHANGELOG.md).

## Features

Only one instance may use each data directory. `pnpm dev` or `pnpm build:dev` creates **Roster Dev** (`com.lucky.roster.dev`), using `~/.roster-dev/` and separate backups/WebView preferences. It can run alongside the installed Roster (`~/.roster/`). The development app copies only the project list on first launch; subsequent app-data changes are independent. Project files and CLI histories still point to their original locations.

- **Unified dark CLI workbench** — opens directly into a full-screen dark workspace with a pinned **Projects** tab alongside open terminal tabs; running terminals sit at the top of the left sidebar, collapsible project groups below, and live **Proxy** and **Phone remote** controls anchored at the bottom, with unified dark dialogs throughout
- **Project overview & split CLI launch** — create, edit, delete, scan-import, filter by group, and search (`⌘/Ctrl + K`); each row displays name, path, full Git branch/change status, and a single split button defaulting to that project's last-used CLI (click to resume/focus, click `▾` to choose any installed CLI: **Claude / Grok / Codex / OpenCode / agy / Qwen / MiMo Code / Command Code (`cmd`) / pi / Kilo**, with explicit full-access entries for `cmd` and `agy`)
- **Multi-tab & split-pane terminal** — supports single, columns, rows, main+stack, and 2×2 grid layouts; collapsible right sidebar holds the file tree, file preview/editor, and project session rail (with filtering, preview, resume, over-window rotation, delete, and OpenCode v2 `session_v2` support); color themes, font size, drag-to-insert path, and close confirmation
- **Phone remote terminal mirroring** — click「Phone remote」in the left sidebar footer and scan the QR code to mirror and control open desktop terminals from your phone (shortcut bar, local touch scrollback, mouse-report filtering). Keep-connected mode shows a live status dot; stopping immediately revokes the PIN. LAN + PIN over plain HTTP (private-network and Tailscale peers only); an optional Android shell app is in `mobile-android/`
- **Collaborate** — choose one installed CLI as the brain and one or more others as workers sharing `.vibe/orchestra/`
- **Project shared memory** (opt-in) — links `.memory` to Claude's per-project memory store with topic browsing, editing, conflict checks, and backup restore
- **Terminal proxy** — toggle in the left sidebar footer writes `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` into newly started CLI terminals so a local Clash/Surge port works without TUN
- **Session attention awareness** — notifies with desktop notification + chime + amber pulsing dot when a terminal finishes output and waits for input
- **Session restore** — remembers open terminal tabs (dir + CLI) and offers to restore them on relaunch; Claude, OpenCode, Grok, Qwen, MiMo Code, and Kilo use `--continue`, Codex uses `resume --last`, and Pi / Command Code look up the latest exact session ID
- **Prompt/snippet library** — reusable prompts/commands with toolbar menu, quick floating cards, and optional scheduled injection (`snippets.json`)
- **Cross-CLI handoff** — review a running CLI's latest project session plus current Git state, edit the draft, and launch any other installed CLI without touching the source session
- **Bounded dialogs** — dialog panels fit the available window height with scrollable content and fixed header/footer actions
- **Menu-bar tray** — macOS menu-bar item opens the app, opens the log, or quits
- **Terminal context %** — Claude tabs show an `NN%` context-window badge estimated from the local transcript (amber ≥70%, red ≥90%)
- **Cross-platform** — macOS (Apple Silicon / Intel) + Windows (x64 / ARM64)
- **Local storage** — data saved to local JSON files

## Project fields

- Name
- Local path
- Remote repository URL
- Group
- Description

## Using the built-in terminal

Click the pinned **Projects** tab in the header or any group in the left sidebar to browse projects; click a row's split CLI button to launch or focus its terminal.

**Workspace modes**
- **Normal**: use the full terminal workspace
- **Relax**: add and manage your own web pages on the right; only HTTPS URLs and HTTP URLs on localhost are allowed. There are no preset sites, so no third-party site loads automatically
- **Entertainment**: choose Tetris or 2048 on the right; Tetris is selected by default the first time, and your last selection is remembered. Click **Terminal** in the right-side bar to return to the Coding area
- Workspace modes and color themes are independent: themes can be switched in any mode, and their backgrounds and character effects apply to the left Coding area

**Launch an AI CLI**
- Each project card shows one-click **Open CLI** buttons for locally installed tools
- If that tool is already running for the project, Roster focuses it. Otherwise it resumes the latest on-disk session; a new session starts only when there is no history. The tab shows a tool badge (claude orange / grok gold / codex blue / opencode green / agy cyan / qwen pink / mimo orange / cmd violet / pi teal / kilo yellow)
- The **+** at the top-left opens a blank terminal (no CLI)
- Prerequisite: the corresponding CLI (`claude` / `grok` / `codex` / `opencode` / `agy` / `qwen` / `mimo` / `cmd` / `pi` / `kilo`; Command Code uses `cmdc` on Windows) must be installed and on your PATH (the terminal uses a login shell, so it will find them)

**Text selection and CLI mouse interaction**
- Drag to select terminal text even when the CLI enables mouse interaction. On macOS, press `⌘C` to copy the selection.
- Hold `Option` on macOS or `Alt` on Windows to click or drag interactive controls inside the CLI. Wheel scrolling works without a modifier.

**File tree + preview** (left)
- The tree is rooted at the active tab's project directory and follows tab switches; folders load lazily on click
- **Single-click a file** → preview on the right; use the pencil in the preview bar to edit code, config, and text (`⌘/Ctrl + S` saves); **double-click** → insert its path into the terminal
- **Drag** a file/folder from the tree onto the terminal → inserts its path (handy for pointing an AI session at a directory)
- Drag the middle splitter to resize the tree; the folder toolbar icon collapses/expands it
- The lower half of the tree is a session rail for the current project: running AI tabs first (click to focus), then recent on-disk sessions (click to resume). Search, preview, and delete stay on the project card. Drag the horizontal splitter to resize; the chevron collapses just the rail

**Cross-CLI handoff**
- Open any running registered CLI tab in a registered project, then click the two-arrow handoff icon in the terminal toolbar
- Roster reads that CLI's latest project session from disk, keeps the available recent natural-language turns, and adds the current branch and changed-file summary. Tool calls, thinking blocks, and system reminders are excluded where the source format exposes them
- Review or edit the draft, choose any other installed target, and confirm. For example, a Grok session can be handed to Claude. Roster writes an ignored local file under `.vibe/handoff/`, starts a fresh target CLI in the same project, and asks it to inspect that file and the real working tree
- The source tab and all working-tree changes remain untouched. The handoff may be sent to the target CLI provider, so remove anything you do not want to share before confirming

**Supported preview formats**
- **Code / config / text**: syntax highlighting (dozens of languages) and direct editing while preserving UTF-8 BOM, LF/CRLF line endings, permissions, ACLs, extended attributes, and supported platform metadata
- **Images**: png / jpg / gif / webp / svg / ico / avif (checkerboard transparency background)
- **Videos**: mp4 / m4v / mov / webm / ogv, with play/pause, seeking, volume and fullscreen controls. Project files stream locally on demand; closing the preview stops playback. Codec availability follows the system WebView (MP4 with H.264/AAC is recommended)
- **PDF**: inline rendering
- **Markdown**: rendered as a formatted page, with a Source / Rendered toggle (XSS-sanitized, safe to preview from any source)
- **CSV / TSV**: rendered as a table, switchable back to source

The editor supports Tab/Shift+Tab indentation and warns before discarding unsaved changes, closing the window, or quitting from the tray. Saves use an atomic same-directory replacement and perform best-effort conflict checks before replacement; detected changes made by a terminal, Git, or another editor stop the save. An unavoidable extreme concurrent-write race can still exist, so keep important files under version control. Binary, non-UTF-8, read-only, mixed-line-ending, and files over 1 MB remain preview-only.

**Right-click menu** (any file/folder in the tree)
- **Open folder** (folder → open in system file manager; file → open its containing folder)
- **Insert path into terminal** / **Copy path**
- **Move to Trash** (recoverable; asks for confirmation first)

**Color themes**
- Toggle via the palette toolbar icon: **Default Dark** / **Homebrew**, plus the pre-installed editable image themes **Sakura Twilight**, **Neon Rain**, and the Chinese-inspired **Moonlit Brocade**
- Image themes have matching animated pointers, trails, and click particles; resize handles keep their native cursors, and reduced-motion preferences disable decorative motion
- **Moonlit Brocade** uses state-aware Retina 2D layers: while no task is running, the 3584×2240 portrait remains pixel-locked and only source-aligned eyelids, fabric light, jewelry glints, and particles animate. Terminal output fades in the same woman seated at a rosewood desk, typing on a visible keyboard; repeated output keeps that Coding scene alive across short pauses, and a second hands-and-keys frame supplies the local typing loop. No idle video, mesh deformation, or whole-image transform is used, so the face, hands, and brocade cannot be replaced or softened between frames; asset failures or reduced-motion preferences keep the static Retina artwork
- Open **DIY Theme** to choose a built-in or local background, base palette, overlay tint/strength, and click effects; multiple themes can be saved, edited, or deleted

**Escape**
- On macOS, Escape is forwarded into the focused terminal so vim, less, and Claude Code can interrupt. Open dialogs and menus still consume Escape first.

**Font size**
- App chrome and terminal: the **Aa** button in the terminal toolbar. Chrome is **Standard** / **Large** (Large by default); terminal size can be stepped or reset
- Terminal shortcuts: `⌘/Ctrl +` to enlarge, `⌘/Ctrl -` to shrink, `⌘/Ctrl 0` to reset, or `⌘/Ctrl + wheel`

**Drag to insert path**
- Drag files/folders from Finder / File Explorer onto a terminal pane → quoted paths are pasted into that pane without pressing Enter. Native drops and file-tree insertion respect the CLI's paste mode; invalid or excessive paths show an error.

## Requirements

- Node.js 18+
- pnpm
- Rust 1.70+

## Install dependencies

```bash
pnpm install
```

## Run in development

```bash
pnpm dev
```

## Build

```bash
pnpm tauri build
```

## Test

```bash
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml
```

For manual layered-character QA, run `python3 -m http.server 4174 --bind 127.0.0.1` from the repository root and open `http://127.0.0.1:4174/tests/terminal-theme-character-fixture.html`. The fixture loads the production controller and assets, exposes character states and a static/dynamic toggle, and supports `?compact=1` for the collapsed-height layout. It is a manual visual harness and is not counted by `pnpm test`.

## Tech stack

- **Frontend**: HTML/CSS/JavaScript (Vanilla)
- **Backend**: Rust + Tauri v2
- **Storage**: JSON files
- **Built-in terminal**: portable-pty (real PTY, cross-platform; ConPTY/PowerShell on Windows) + xterm.js (vendored)
- **File preview/editing**: highlight.js (highlighting) / marked (Markdown) / DOMPurify (sanitizing), all vendored with no CDN dependency; the Rust backend handles conflict detection and atomic saves

## AI agent instructions

The project root contains `CLAUDE.md`, `AGENTS.md`, and `opencode.json` — these are **local-only** AI instruction files (added to `.gitignore`, not committed to the repository). They configure how Claude Code, Codex, and OpenCode interact with this project.

## Data location

- macOS: `~/.roster/`（隐藏目录，避免清理软件误删）
- Windows: `~\.roster\`
- Linux: `~/.roster/`

  首次启动自动从 `~/.vibe-coding-manage/` 和更早的 Application Support 目录迁移。核心文件：
  - `projects.json` — project data

## Download

Grab the build for your platform from [Releases](https://github.com/luckylee6666/roster/releases):

| Platform | File |
| --- | --- |
| macOS (Apple Silicon) | `Roster_x.y.z_aarch64.dmg` |
| macOS (Intel) | `Roster_x.y.z_x64.dmg` |
| Windows x64 | `..._x64-setup.exe` (installer) or `..._x64_en-US.msi` |
| Windows ARM64 | `..._arm64-setup.exe` (installer) or `..._arm64_en-US.msi` (Surface / Snapdragon ARM devices) |

The release workflow builds Apple Silicon and Intel Mac DMGs separately. Choose `aarch64.dmg` for Apple M-series chips and `x64.dmg` for Intel processors. Intel Mac packages are available starting with v1.9.5; older releases are unchanged.

### macOS install

The published DMG is ad-hoc signed, so the first launch is blocked by macOS:

1. Open the `.dmg` and drag `Roster.app` into Applications
2. The first launch shows "cancelled" / "move to Trash"
3. Open **System Settings → Privacy & Security** and scroll to the bottom
4. Under "Security" you'll see `"Roster" was blocked because it is from an unidentified developer`
5. Click **Open Anyway**, confirm with your password

### Windows install

Unsigned, so SmartScreen will warn on first run:

1. Download the `*-setup.exe` for your architecture and double-click to install
2. If **"Windows protected your PC"** appears, click **More info → Run anyway**
3. Pick x64 or ARM64 to match your CPU architecture
