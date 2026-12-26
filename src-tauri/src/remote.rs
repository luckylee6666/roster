// 内嵌远程服务：手机端（局域网）通过浏览器访问，镜像并控制桌面已开的终端会话。
//
// 数据流：PTY ←→ RemoteHub（会话表 + 滚动缓存 + 广播通道）←→ WebSocket ←→ 手机 xterm.js
// 桌面窗口仍走 Tauri 事件，手机走这里的 WS，两边订阅同一批会话，互不影响。
//
// 安全：服务绑定 0.0.0.0 但**只接受私有网段/Tailscale 来源**（require_private_peer），
// 公网即便误做端口映射也拿不到握手；应用层仍要求 6 位 PIN（启动时随机生成，桌面 UI 展示），
// 连续猜错会触发指数退避锁定（见 AuthGuard），比对用定长比较避免时序侧信道。
// 这一层暴露的是「在本机跑 shell」的能力，PIN 是最低门槛；明文 HTTP 只建议在可信局域网
// 或经 Tailscale 使用（防嗅探需要 TLS，尚未实现）。关闭面板会调用 stop()：清空 PIN、
// 断开所有已连接会话、停止监听，下次打开才重新暴露。

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, Query, Request, State,
    },
    http::{header, HeaderName, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use base64::Engine;
use portable_pty::{Child, MasterPty};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::io::Write;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, Semaphore};

/// 连续错误 PIN 达到这个次数后开始锁定，防止暴力枚举 6 位 PIN。
const MAX_AUTH_FAILS: u32 = 5;
/// 每多失败一次翻倍的基础锁定时长；封顶见下方 `.min(...)`。
const LOCKOUT_BASE: Duration = Duration::from_secs(30);
const LOCKOUT_CAP: Duration = Duration::from_secs(15 * 60);
/// 按来源 IP 追踪鉴权失败状态，封顶保留 256 个对端，防止内存膨胀。
const MAX_AUTH_PEERS: usize = 256;
/// 最多允许同时保持的手机远程 WebSocket 连接数。
const MAX_WS_CONNECTIONS: usize = 16;

#[derive(Default)]
struct PeerAuth {
    fails: u32,
    locked_until: Option<Instant>,
    last_seen: Option<Instant>,
}

#[derive(Default)]
struct AuthGuard {
    peers: HashMap<IpAddr, PeerAuth>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AuthOutcome {
    Allowed,
    Invalid,
    Locked,
}

/// 定长比较，避免字节级提前退出泄露 PIN 前缀的时序信息。
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// 单个会话的滚动缓存上限（字节）。手机连上时回放最近这么多输出，避免黑屏。
const SCROLLBACK_CAP: usize = 256 * 1024;
/// WebSocket JSON 帧和其中单次终端键入的硬上限，避免已认证客户端用大帧耗尽内存。
const MAX_WS_MESSAGE_SIZE: usize = 64 * 1024;
const MAX_TERMINAL_INPUT_SIZE: usize = 32 * 1024;

/// 一个活跃的伪终端会话：保留 master（resize）、writer（写入键入）、child（kill）。
pub struct PtySession {
    pub master: Box<dyn MasterPty + Send>,
    /// Arc<Mutex<>>：让写入在锁外进行，一个会话的阻塞写不至于攥着全局 sessions 锁楔死其它会话。
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub child: Box<dyn Child + Send + Sync>,
}

impl Drop for PtySession {
    fn drop(&mut self) {
        // 任何错误路径、覆盖或显式清理只要释放会话，都必须回收子进程。
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// 会话元信息，供手机端列表展示（桌面那边叫「人物」/标签名）。
#[derive(Clone, Serialize)]
pub struct SessionMeta {
    pub id: String,
    pub name: String,
    pub tool: String,
    #[serde(skip)]
    pub cwd: String,
    #[serde(default)]
    pub busy: bool,
    #[serde(default)]
    pub attention: bool,
}

/// 一段终端输出（base64，避免切断转义序列 / 多字节字符）。
#[derive(Clone)]
pub struct OutputMsg {
    pub id: String,
    pub data: String,
}

/// 所有终端状态的单一持有者，被 Tauri 托管的 TerminalState 与 axum 服务共享（克隆即共享 Arc）。
#[derive(Clone)]
pub struct RemoteHub {
    pub sessions: Arc<Mutex<HashMap<String, PtySession>>>,
    pub metas: Arc<Mutex<HashMap<String, SessionMeta>>>,
    pub scrollback: Arc<Mutex<HashMap<String, VecDeque<u8>>>>,
    pub output_tx: broadcast::Sender<OutputMsg>,
    pub exit_tx: broadcast::Sender<String>,
    pub token: Arc<Mutex<String>>,
    pub port: u16,
    /// axum 服务是否已起。按需启动：用户首次打开「手机远程」面板才监听端口，
    /// 关闭面板时 `stop()` 会把这个复位，允许下次重新按需启动（新 PIN、新监听）。
    started: Arc<AtomicBool>,
    /// 停止代数：每次 stop() 自增。start_server 在订阅广播前先记下当前代数，
    /// 绑定端口后再核对——覆盖"stop 发生在订阅之前、关闭信号收不到"的竞态，
    /// 否则旧服务会一直监听并把下次打开的新 PIN 服务挤掉（端口占用）。
    stop_epoch: Arc<AtomicU64>,
    auth: Arc<Mutex<AuthGuard>>,
    ws_slots: Arc<Semaphore>,
    /// 广播一次即：(1) 通知 axum accept 循环优雅关闭，不再接受新连接；
    /// (2) 所有正在桥接的 WS 会话各自收到信号后主动断开——两者共用一个信号，
    /// 保证「停止」是真的停止，而不是只关掉了监听、留着已连上的手机继续用。
    shutdown_tx: broadcast::Sender<()>,
}

impl RemoteHub {
    pub fn new(port: u16) -> Self {
        let (output_tx, _) = broadcast::channel(2048);
        let (exit_tx, _) = broadcast::channel(64);
        let (shutdown_tx, _) = broadcast::channel(8);
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            metas: Arc::new(Mutex::new(HashMap::new())),
            scrollback: Arc::new(Mutex::new(HashMap::new())),
            output_tx,
            exit_tx,
            token: Arc::new(Mutex::new(String::new())),
            port,
            started: Arc::new(AtomicBool::new(false)),
            stop_epoch: Arc::new(AtomicU64::new(0)),
            auth: Arc::new(Mutex::new(AuthGuard::default())),
            ws_slots: Arc::new(Semaphore::new(MAX_WS_CONNECTIONS)),
            shutdown_tx,
        }
    }

    /// 首次调用返回 true（并把状态置为已启动），之后恒返回 false，直到 `stop()` 复位。
    pub fn start_if_needed(&self) -> bool {
        self.started
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }

    #[cfg(test)]
    pub fn is_started(&self) -> bool {
        self.started.load(Ordering::SeqCst)
    }

    /// 真正停止手机端服务：清空 PIN（旧 PIN 立即失效）、复位启动状态（允许下次重新
    /// 生成新 PIN 并监听）、广播关闭信号（accept 循环停止 + 所有已连接的手机会话断开）。
    pub fn stop(&self) {
        self.started.store(false, Ordering::SeqCst);
        if let Ok(mut t) = self.token.lock() {
            t.clear();
        }
        self.stop_epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut g) = self.auth.lock() {
            *g = AuthGuard::default();
        }
        let _ = self.shutdown_tx.send(());
    }

    /// 释放并回收全部活跃 PTY 会话（应用退出时调用）。
    pub fn close_all_sessions(&self) {
        if let Ok(mut sb) = self.scrollback.lock() {
            sb.clear();
        }
        if let Ok(mut m) = self.metas.lock() {
            m.clear();
        }
        let drained: Vec<PtySession> = self
            .sessions
            .lock()
            .map(|mut s| s.drain().map(|(_, pty)| pty).collect())
            .unwrap_or_default();
        drop(drained);
    }

    /// 更新会话的忙/待处理状态，供手机远程列表实时区分「待处理 / 运行中」。
    pub fn set_session_activity(&self, id: &str, busy: bool, attention: bool) {
        if let Ok(mut metas) = self.metas.lock() {
            if let Some(meta) = metas.get_mut(id) {
                meta.busy = busy;
                meta.attention = attention;
            }
        }
    }

    /// 由 reader 线程调用：把一段输出同时广播给 WS 客户端并追加进滚动缓存。
    /// `encoded` 由调用方算好（与桌面事件复用同一次 base64，避免对同一块编码两遍）。
    pub fn publish(&self, id: &str, raw: &[u8], encoded: String) {
        // 没有订阅者时 send 返回 Err，忽略即可。
        let _ = self.output_tx.send(OutputMsg {
            id: id.to_string(),
            data: encoded,
        });
        if let Ok(mut sb) = self.scrollback.lock() {
            let buf = sb.entry(id.to_string()).or_default();
            if raw.len() >= SCROLLBACK_CAP {
                buf.clear();
                buf.extend(&raw[raw.len() - SCROLLBACK_CAP..]);
            } else {
                let overflow = (buf.len() + raw.len()).saturating_sub(SCROLLBACK_CAP);
                if overflow > 0 {
                    buf.drain(0..overflow);
                }
                buf.extend(raw.iter().copied());
            }
        }
    }

    /// 拷贝指定会话当前的滚动缓存快照（用于手机回放和上下文窗口探测）。
    pub fn scrollback_snapshot(&self, id: &str) -> Option<Vec<u8>> {
        self.scrollback
            .lock()
            .ok()
            .and_then(|sb| sb.get(id).map(|buf| buf.iter().copied().collect()))
    }

    /// 从所有表里移除一个会话（sessions / metas / scrollback），返回被移除的 PtySession（若有）。
    /// 手动关闭和 PTY 自行 EOF 两条路径都走这里，避免「删了 A 表忘了 B 表」式泄漏。
    /// 锁逐个获取、各自即刻释放，不嵌套——与文件内其他用法一致，无死锁风险。
    pub fn cleanup_session(&self, id: &str) -> Option<PtySession> {
        if let Ok(mut sb) = self.scrollback.lock() {
            sb.remove(id);
        }
        if let Ok(mut m) = self.metas.lock() {
            m.remove(id);
        }
        self.sessions.lock().ok().and_then(|mut s| s.remove(id))
    }

    /// 由 reader 线程在 EOF 时调用：广播退出并清理该会话（含 sessions，防 PtySession 泄漏）。
    pub fn mark_exit(&self, id: &str) {
        let _ = self.exit_tx.send(id.to_string());
        // PtySession::drop 统一 kill/wait，覆盖 EOF、手动关闭和中途失败路径。
        drop(self.cleanup_session(id));
    }
}

fn build_router(hub: RemoteHub) -> Router {
    Router::new()
        .route("/", get(serve_index))
        .route("/vendor/xterm.css", get(serve_xterm_css))
        .route("/vendor/xterm.js", get(serve_xterm_js))
        .route("/vendor/addon-fit.js", get(serve_fit_js))
        .route("/app/main.js", get(serve_app_main_js))
        .route("/app/terminal.js", get(serve_app_terminal_js))
        .route("/api/sessions", get(list_sessions))
        .route("/ws", get(ws_handler))
        .layer(middleware::from_fn(security_headers))
        .layer(middleware::from_fn(require_private_peer))
        .with_state(hub)
}

/// 绑定监听端口并在 Tauri 共享 tokio 运行时上启动 axum 服务。
/// 绑定失败时会立即复位 `started` 状态并向上游返回明确错误，避免面板显示无效二维码且卡死。
pub async fn start_server(hub: RemoteHub) -> Result<(), String> {
    let epoch = hub.stop_epoch.load(Ordering::SeqCst);
    let port = hub.port;
    let mut shutdown_rx = hub.shutdown_tx.subscribe();
    let listener = match tokio::net::TcpListener::bind(("0.0.0.0", port)).await {
        Ok(listener) => listener,
        Err(first_err) => {
            // 刚 stop 后旧 listener 可能正处于释放尾声，短暂退避重试一次。
            std::thread::sleep(Duration::from_millis(80));
            if hub.stop_epoch.load(Ordering::SeqCst) != epoch || !hub.started.load(Ordering::SeqCst)
            {
                return Ok(());
            }
            match tokio::net::TcpListener::bind(("0.0.0.0", port)).await {
                Ok(listener) => listener,
                Err(e) => {
                    if hub.stop_epoch.load(Ordering::SeqCst) == epoch {
                        hub.started.store(false, Ordering::SeqCst);
                        if let Ok(mut t) = hub.token.lock() {
                            t.clear();
                        }
                    }
                    crate::log_error!("手机远程端口 {port} 绑定失败：{first_err} / {e}");
                    return Err(format!("端口 {port} 已被占用或无法监听：{e}"));
                }
            }
        }
    };
    if hub.stop_epoch.load(Ordering::SeqCst) != epoch || !hub.started.load(Ordering::SeqCst) {
        return Ok(());
    }
    let app = build_router(hub.clone());
    tauri::async_runtime::spawn(async move {
        let serve = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            let _ = shutdown_rx.recv().await;
        });
        if let Err(e) = serve.await {
            crate::log_warn!("手机远程服务异常退出：{e}");
        }
        if hub.stop_epoch.load(Ordering::SeqCst) == epoch {
            hub.started.store(false, Ordering::SeqCst);
        }
    });
    Ok(())
}

// ===== 网络层守卫 =====

/// 只接受私有网段 / Tailscale 来源：公网（误做端口映射或接在公共网段）直接 403，
/// 连 PIN 都不用猜。Tailscale 的 100.64.0.0/10 与 IPv6 ULA/链路本地一并放行。
fn is_private_peer(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]))
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_private_peer(IpAddr::V4(v4));
            }
            v6.is_loopback() || v6.is_unique_local() || v6.is_unicast_link_local()
        }
    }
}

async fn require_private_peer(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    request: Request,
    next: Next,
) -> Response {
    if !is_private_peer(addr.ip()) {
        return (StatusCode::FORBIDDEN, "仅允许局域网或 Tailscale 访问").into_response();
    }
    next.run(request).await
}

/// 手机页与接口一律不缓存，顺带补两个常规安全头。
async fn security_headers(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("no-referrer"),
    );
    response
}

// ===== 静态资源（编译期嵌入二进制，离线可用，不走 CDN）=====

fn asset(content_type: &'static str, body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, content_type)], body).into_response()
}

async fn serve_index() -> Response {
    // 页面禁缓存：开发期频繁改动，手机浏览器缓存旧版会导致「改了没生效」。
    (
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store, must-revalidate"),
        ],
        include_str!("../mobile/index.html"),
    )
        .into_response()
}
async fn serve_xterm_css() -> Response {
    asset(
        "text/css; charset=utf-8",
        include_str!("../../src/vendor/xterm.css"),
    )
}
async fn serve_xterm_js() -> Response {
    asset(
        "application/javascript; charset=utf-8",
        include_str!("../../src/vendor/xterm.js"),
    )
}
async fn serve_fit_js() -> Response {
    asset(
        "application/javascript; charset=utf-8",
        include_str!("../../src/vendor/addon-fit.js"),
    )
}

const JS: &str = "application/javascript; charset=utf-8";

async fn serve_app_main_js() -> Response {
    asset(JS, include_str!("../mobile/main.js"))
}
async fn serve_app_terminal_js() -> Response {
    asset(JS, include_str!("../mobile/terminal.js"))
}

// ===== 鉴权 + API =====

fn check_auth_at(hub: &RemoteHub, peer: IpAddr, provided: &str, now: Instant) -> AuthOutcome {
    let want = hub.token.lock().map(|t| t.clone()).unwrap_or_default();
    let matched = !want.is_empty() && constant_time_eq(provided.as_bytes(), want.as_bytes());

    let mut guard = match hub.auth.lock() {
        Ok(g) => g,
        Err(_) => return AuthOutcome::Invalid,
    };

    if !guard.peers.contains_key(&peer) && guard.peers.len() >= MAX_AUTH_PEERS {
        // 先清理已过锁定期且久未访问的对端，避免满表后无法记录新对端。
        guard.peers.retain(|_, entry| {
            entry.locked_until.is_some_and(|until| now < until)
                || entry
                    .last_seen
                    .is_some_and(|seen| now.saturating_duration_since(seen) < LOCKOUT_CAP)
        });
        if guard.peers.len() >= MAX_AUTH_PEERS {
            if let Some(oldest) = guard
                .peers
                .iter()
                .min_by_key(|(_, entry)| entry.last_seen)
                .map(|(ip, _)| *ip)
            {
                guard.peers.remove(&oldest);
            }
        }
    }

    let entry = guard.peers.entry(peer).or_default();
    entry.last_seen = Some(now);

    // 必须先执行锁定检查再放行匹配：按来源 IP 隔离锁定，既堵住 6 位 PIN 暴力枚举，
    // 也不会因局域网其他设备输错而把合法手机锁死。
    if let Some(until) = entry.locked_until {
        if now < until {
            return AuthOutcome::Locked;
        }
        entry.locked_until = None;
    }

    if matched {
        entry.fails = 0;
        entry.locked_until = None;
        return AuthOutcome::Allowed;
    }

    entry.fails = entry.fails.saturating_add(1);
    if entry.fails >= MAX_AUTH_FAILS {
        let extra = entry.fails - MAX_AUTH_FAILS;
        let backoff = LOCKOUT_BASE
            .saturating_mul(1u32 << extra.min(5))
            .min(LOCKOUT_CAP);
        entry.locked_until = Some(now + backoff);
    }
    AuthOutcome::Invalid
}

fn check_auth(hub: &RemoteHub, peer: IpAddr, q: &HashMap<String, String>) -> AuthOutcome {
    let provided = q.get("token").map(|s| s.as_str()).unwrap_or("");
    check_auth_at(hub, peer, provided, Instant::now())
}

fn auth_rejection(outcome: AuthOutcome) -> Response {
    match outcome {
        AuthOutcome::Locked => {
            (StatusCode::TOO_MANY_REQUESTS, "尝试过多，请稍后再试").into_response()
        }
        _ => (StatusCode::UNAUTHORIZED, "PIN 错误").into_response(),
    }
}

/// 列出当前活跃会话，供手机端选「人物」。需 PIN。
async fn list_sessions(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    State(hub): State<RemoteHub>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let outcome = check_auth(&hub, addr.ip(), &q);
    if outcome != AuthOutcome::Allowed {
        return auth_rejection(outcome);
    }
    let metas: Vec<SessionMeta> = hub
        .metas
        .lock()
        .map(|m| m.values().cloned().collect())
        .unwrap_or_default();
    axum::Json(metas).into_response()
}

// ===== WebSocket：双向桥接一个会话 =====

async fn ws_handler(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    ws: WebSocketUpgrade,
    State(hub): State<RemoteHub>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let outcome = check_auth(&hub, addr.ip(), &q);
    if outcome != AuthOutcome::Allowed {
        return auth_rejection(outcome);
    }
    let id = match q.get("id") {
        Some(id) if !id.is_empty() => id.clone(),
        _ => return (StatusCode::BAD_REQUEST, "缺少会话 id").into_response(),
    };
    let Ok(permit) = hub.ws_slots.clone().try_acquire_owned() else {
        return (StatusCode::TOO_MANY_REQUESTS, "同时连接的终端过多").into_response();
    };
    ws.max_message_size(MAX_WS_MESSAGE_SIZE)
        .max_frame_size(MAX_WS_MESSAGE_SIZE)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
            handle_socket(socket, hub, id).await;
        })
}

async fn handle_socket(mut socket: WebSocket, hub: RemoteHub, id: String) {
    // 先订阅，再快照滚动缓存——宁可首屏重复一小段，也不丢中间产生的输出。
    let mut out_rx = hub.output_tx.subscribe();
    let mut exit_rx = hub.exit_tx.subscribe();
    let mut shutdown_rx = hub.shutdown_tx.subscribe();

    // 订阅后再确认会话仍在运行：避免连上已退出/不存在会话时永不收到 exit 而干等。
    let (exists, size) = hub
        .sessions
        .lock()
        .ok()
        .map(|s| {
            let found = s.get(&id);
            (
                found.is_some(),
                found.and_then(|p| p.master.get_size().ok()),
            )
        })
        .unwrap_or((false, None));
    if !exists {
        let _ = socket.send(Message::Text("{\"t\":\"exit\"}".into())).await;
        return;
    }

    // 告知手机端 PTY 的真实尺寸：手机按此 cols/rows 镜像渲染（自动缩字号铺满宽度），
    // 不反过来改 PTY，桌面端尺寸不受影响。
    if let Some(sz) = size {
        let frame = format!(
            "{{\"t\":\"size\",\"cols\":{},\"rows\":{}}}",
            sz.cols, sz.rows
        );
        if socket.send(Message::Text(frame)).await.is_err() {
            return;
        }
    }

    if !send_scrollback(&mut socket, &hub, &id, false).await {
        return;
    }

    loop {
        tokio::select! {
            out = out_rx.recv() => match out {
                Ok(msg) if msg.id == id => {
                    if socket.send(Message::Text(out_frame(&msg.data))).await.is_err() {
                        break;
                    }
                }
                Ok(_) => {}
                // Lagged：客户端跟不上丢了一段——这一段里可能含被切断的转义序列，
                // 光等重绘不一定自愈。重发「整屏复位 + 滚动缓存」让 xterm 状态回到一致。
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    if !send_scrollback(&mut socket, &hub, &id, true).await {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Closed) => break,
            },
            ex = exit_rx.recv() => match ex {
                Ok(eid) if eid == id => {
                    let _ = socket.send(Message::Text("{\"t\":\"exit\"}".into())).await;
                    break;
                }
                Ok(_) => {}
                Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(broadcast::error::RecvError::Closed) => break,
            },
            inbound = socket.recv() => match inbound {
                Some(Ok(Message::Text(txt))) => handle_client_msg(&hub, &id, &txt).await,
                Some(Ok(Message::Close(_))) | None => break,
                Some(Err(_)) => break,
                _ => {}
            },
            // 桌面端主动 stop()：把这个已经连上的手机会话也一并断开，
            // 不然只关监听端口，已建立的连接会继续用旧 PIN 对应的会话工作。
            _ = shutdown_rx.recv() => {
                let _ = socket.send(Message::Close(None)).await;
                break;
            }
        }
    }
}

fn out_frame(b64: &str) -> String {
    // {"t":"o","d":"<base64>"} —— 手裸拼 JSON，data 是 base64（无需转义）。
    format!("{{\"t\":\"o\",\"d\":\"{b64}\"}}")
}

/// 把会话的滚动缓存作为一个 'o' 帧发给客户端。`reset=true` 时在前面加 `\x1bc`
/// （xterm 整屏复位），用于 Lagged 后清掉残缺状态再重放，避免错乱画面残留。
/// 返回 false 表示 socket 已断，调用方应结束。
async fn send_scrollback(socket: &mut WebSocket, hub: &RemoteHub, id: &str, reset: bool) -> bool {
    let snap = hub.scrollback_snapshot(id);
    let buf = match snap {
        Some(b) if !b.is_empty() => b,
        _ => return true,
    };
    let payload = if reset {
        let mut v = Vec::with_capacity(buf.len() + 2);
        v.extend_from_slice(b"\x1bc");
        v.extend_from_slice(&buf);
        v
    } else {
        buf
    };
    let d = base64::engine::general_purpose::STANDARD.encode(&payload);
    socket.send(Message::Text(out_frame(&d))).await.is_ok()
}

/// 手机终端镜像只该发键盘输入。鼠标上报（SGR `ESC[<b;x;yM/m`、X10 `ESC[M` + 三个编码字符、
/// urxvt `ESC[b;x;yM`）一律剥掉：坐标对应的是手机上缩放过的画面，不是这里的 PTY；xterm 6 beta
/// 还会把触摸滑动合成成坐标为 NaN 的上报，漏进 CLI 输入框就成了「aN;NaNM」乱码。手机页已经不发，
/// 这里是兜底。
fn strip_mouse_reports(data: &str) -> String {
    let mut out = String::with_capacity(data.len());
    let mut rest = data;
    while let Some(pos) = rest.find("\x1b[") {
        out.push_str(&rest[..pos]);
        let seq = &rest[pos..];
        match mouse_report_len(seq) {
            Some(len) => rest = &seq[len..],
            None => {
                out.push_str("\x1b[");
                rest = &seq[2..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// `seq` 以 `ESC [` 开头：若是一段完整的鼠标上报，返回它的字节长度（落在字符边界上）。
fn mouse_report_len(seq: &str) -> Option<usize> {
    let mut chars = seq[2..].char_indices();
    let (_, first) = chars.next()?;
    match first {
        // SGR；xterm 算坏坐标时参数里会出现 NaN / Infinity / 负号。
        '<' => {
            for (idx, ch) in chars {
                match ch {
                    'M' | 'm' => return Some(2 + idx + 1),
                    '0'..='9' | ';' | '-' | 'N' | 'a' | 'I' | 'n' | 'f' | 'i' | 't' | 'y'
                        if idx < 64 => {}
                    _ => return None,
                }
            }
            None
        }
        // X10：ESC [ M 后跟三个编码字符（坐标大时是多字节字符）。
        'M' => chars.nth(2).map(|(idx, ch)| 2 + idx + ch.len_utf8()),
        // urxvt：恰好三段数字、以 M 结尾。键盘的 `ESC[1;5A`、`ESC[3~` 之类不会命中。
        '0'..='9' => {
            let mut separators = 0;
            for (idx, ch) in chars {
                match ch {
                    '0'..='9' if idx < 32 => {}
                    ';' if idx < 32 => separators += 1,
                    'M' => return (separators == 2).then_some(2 + idx + 1),
                    _ => return None,
                }
            }
            None
        }
        _ => None,
    }
}

fn parse_client_input(txt: &str) -> Option<String> {
    if txt.len() > MAX_WS_MESSAGE_SIZE {
        return None;
    }
    let v: serde_json::Value = match serde_json::from_str(txt) {
        Ok(v) => v,
        Err(_) => return None,
    };
    if v.get("t").and_then(|t| t.as_str()) != Some("i") {
        return None;
    }
    let data = v.get("d").and_then(|d| d.as_str())?;
    if data.len() > MAX_TERMINAL_INPUT_SIZE {
        return None;
    }
    let data = strip_mouse_reports(data);
    (!data.is_empty()).then_some(data)
}

/// 处理手机键入。解析/长度校验留在 async 线程，可能阻塞的 PTY 写入移到 blocking 池；
/// 每个 WebSocket 仍串行 await，避免同一客户端无限堆积后台写任务。
async fn handle_client_msg(hub: &RemoteHub, id: &str, txt: &str) {
    let Some(data) = parse_client_input(txt) else {
        return;
    };
    let writer = hub
        .sessions
        .lock()
        .ok()
        .and_then(|s| s.get(id).map(|p| p.writer.clone()));
    if let Some(writer) = writer {
        let _ = tokio::task::spawn_blocking(move || {
            if let Ok(mut w) = writer.lock() {
                let _ = w.write_all(data.as_bytes());
                let _ = w.flush();
            }
        })
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_peer_filter_allows_lan_and_tailscale_only() {
        for allowed in [
            "127.0.0.1",
            "192.168.1.20",
            "10.0.0.5",
            "172.16.3.4",
            "169.254.1.1",
            "100.64.0.7",
            "100.127.255.254",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:192.168.1.1",
        ] {
            assert!(
                is_private_peer(allowed.parse().unwrap()),
                "应放行 {allowed}"
            );
        }
        for denied in [
            "8.8.8.8",
            "1.1.1.1",
            "100.63.0.1",
            "100.128.0.1",
            "2001:4860:4860::8888",
            "::ffff:8.8.8.8",
        ] {
            assert!(!is_private_peer(denied.parse().unwrap()), "应拒绝 {denied}");
        }
    }

    #[test]
    fn client_input_accepts_small_input_only() {
        assert_eq!(
            parse_client_input(r#"{"t":"i","d":"ls\n"}"#).as_deref(),
            Some("ls\n")
        );
        assert_eq!(parse_client_input(r#"{"t":"r","cols":80}"#), None);
        assert_eq!(parse_client_input("not-json"), None);
    }

    #[test]
    fn mouse_reports_never_reach_the_pty() {
        // 手机上滑时 xterm 合成的坏滚轮上报：整段丢掉，不留「aN;NaNM」。
        let garbage = "\x1b[<64;NaN;NaNM".repeat(5);
        let frame = serde_json::json!({ "t": "i", "d": garbage }).to_string();
        assert_eq!(parse_client_input(&frame), None);
        assert_eq!(
            strip_mouse_reports("ls\x1b[<0;10;5Mabc\x1b[<0;10;5m"),
            "lsabc"
        );
        assert_eq!(strip_mouse_reports("\x1b[<65;-Infinity;3M提交"), "提交");
        // X10 坐标大时是多字节字符，不能切在字符中间。
        assert_eq!(strip_mouse_reports("\x1b[M ¡€x"), "x");
        assert_eq!(strip_mouse_reports("\x1b[32;10;5Mok"), "ok");
    }

    #[test]
    fn keyboard_sequences_pass_through() {
        for keys in [
            "\x1b[A",
            "\x1b[1;5C",
            "\x1b[3~",
            "\x1b",
            "\x1b[",
            "\x1b[<",
            "中文\r",
            "\x03",
        ] {
            assert_eq!(strip_mouse_reports(keys), keys, "{keys:?}");
        }
        assert_eq!(
            parse_client_input(r#"{"t":"i","d":"\u001b[A"}"#).as_deref(),
            Some("\x1b[A")
        );
    }

    #[test]
    fn client_input_rejects_oversized_data() {
        let data = "x".repeat(MAX_TERMINAL_INPUT_SIZE + 1);
        let frame = serde_json::json!({ "t": "i", "d": data }).to_string();
        assert_eq!(parse_client_input(&frame), None);
    }

    #[test]
    fn auth_lockout_blocks_even_valid_pin_per_peer_and_backs_off() {
        let hub = RemoteHub::new(8787);
        *hub.token.lock().unwrap() = "123456".into();
        let attacker: IpAddr = "192.168.1.50".parse().unwrap();
        let phone: IpAddr = "192.168.1.99".parse().unwrap();
        let t0 = Instant::now();

        for i in 0..MAX_AUTH_FAILS {
            assert_eq!(
                check_auth_at(&hub, attacker, "000000", t0 + Duration::from_secs(i as u64)),
                AuthOutcome::Invalid
            );
        }
        // 锁定期间即便猜中正确 PIN 也必须拒绝（429），堵住暴力枚举绕过。
        assert_eq!(
            check_auth_at(&hub, attacker, "123456", t0 + Duration::from_secs(10)),
            AuthOutcome::Locked
        );
        // 另一台合法手机不受攻击者 IP 的锁定影响。
        assert_eq!(
            check_auth_at(&hub, phone, "123456", t0 + Duration::from_secs(10)),
            AuthOutcome::Allowed
        );
        // 第一个 30s 锁定期过后，再错一次应翻倍升级到 60s。
        let after_first = t0 + Duration::from_secs(MAX_AUTH_FAILS as u64) + LOCKOUT_BASE;
        assert_eq!(
            check_auth_at(&hub, attacker, "000000", after_first),
            AuthOutcome::Invalid
        );
        assert_eq!(
            check_auth_at(
                &hub,
                attacker,
                "123456",
                after_first + Duration::from_secs(45)
            ),
            AuthOutcome::Locked
        );
        assert_eq!(
            check_auth_at(
                &hub,
                attacker,
                "123456",
                after_first + Duration::from_secs(61)
            ),
            AuthOutcome::Allowed
        );
    }

    #[test]
    fn scrollback_ring_keeps_latest_bytes_and_cleanup_clears_tables() {
        let hub = RemoteHub::new(8787);
        let first = vec![b'a'; SCROLLBACK_CAP - 10];
        let second = vec![b'b'; 30];
        hub.publish("s1", &first, String::new());
        hub.publish("s1", &second, String::new());
        let snap = hub.scrollback_snapshot("s1").unwrap();
        assert_eq!(snap.len(), SCROLLBACK_CAP);
        assert!(snap[..SCROLLBACK_CAP - 30].iter().all(|&b| b == b'a'));
        assert!(snap[SCROLLBACK_CAP - 30..].iter().all(|&b| b == b'b'));

        hub.metas.lock().unwrap().insert(
            "s1".into(),
            SessionMeta {
                id: "s1".into(),
                name: "demo".into(),
                tool: "codex".into(),
                cwd: "/tmp".into(),
                busy: false,
                attention: false,
            },
        );
        hub.cleanup_session("s1");
        assert!(hub.scrollback_snapshot("s1").is_none());
        assert!(hub.metas.lock().unwrap().is_empty());
    }

    #[test]
    fn hub_stop_clears_token_and_resets_started() {
        let hub = RemoteHub::new(8787);
        assert!(hub.start_if_needed());
        assert!(!hub.start_if_needed());
        *hub.token.lock().unwrap() = "654321".into();
        hub.stop();
        assert!(!hub.is_started());
        assert!(hub.token.lock().unwrap().is_empty());
        assert!(hub.start_if_needed());
    }
}
