//! Process lifecycle: start-time tracking, the listening socket, and graceful
//! shutdown.
//!
//! Kingdom binds its own listener and is restarted by relaunching it, so there
//! is no socket hand-off to a service manager and no in-place binary swap.
//! SIGHUP, SIGTERM, and SIGINT all mean the same thing here: shut down cleanly.

use chrono::{DateTime, Utc};
use std::net::SocketAddr;
use std::time::{Duration, Instant};
use tokio::net::TcpListener;

/// Tracks process start time for uptime reporting on shutdown
static START_TIME: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

/// Tracks process start wall-clock time for absolute start-time reporting.
static START_WALL: std::sync::OnceLock<DateTime<Utc>> = std::sync::OnceLock::new();

/// Call at startup to record the process start time.
pub fn record_start_time() {
    START_TIME.get_or_init(Instant::now);
    START_WALL.get_or_init(Utc::now);
}

/// Process uptime in seconds, or 0 if the start time was never recorded.
pub fn uptime_secs() -> u64 {
    START_TIME.get().map_or(0, |t| t.elapsed().as_secs())
}

/// Wall-clock time the process started, if it was recorded.
pub fn started_at() -> Option<DateTime<Utc>> {
    START_WALL.get().copied()
}

/// Bind the listening socket.
pub async fn get_listener(addr: SocketAddr) -> std::io::Result<TcpListener> {
    tracing::debug!(addr = %addr, "Binding listener");
    let listener = TcpListener::bind(addr).await?;
    configure_tcp_options(&listener)?;
    Ok(listener)
}

/// Set TCP keepalive and user timeout on the listener socket.
///
/// Options are inherited by all accepted connections, so stale clients
/// (e.g. SSE streams whose TCP FIN was lost in transit) are reaped within
/// ~90s instead of the OS default of ~2 hours.
///
/// - `SO_KEEPALIVE` + `TCP_KEEPIDLE`/`INTVL`: reap truly idle connections
/// - `TCP_USER_TIMEOUT`: reap connections where a write (e.g. SSE ping) goes
///   unacknowledged — the critical path for our 15s app-level keepalive
fn configure_tcp_options(listener: &TcpListener) -> std::io::Result<()> {
    use socket2::{SockRef, TcpKeepalive};

    let sock = SockRef::from(listener);

    let keepalive = TcpKeepalive::new()
        .with_time(Duration::from_secs(60))
        .with_interval(Duration::from_secs(10));

    #[cfg(target_os = "linux")]
    let keepalive = keepalive.with_retries(3);

    sock.set_tcp_keepalive(&keepalive)?;

    #[cfg(target_os = "linux")]
    sock.set_tcp_user_timeout(Some(Duration::from_secs(60)))?;

    Ok(())
}

/// Resolves when the server should shut down.
pub async fn shutdown_signal() {
    use tokio::signal::unix::{signal, SignalKind};

    let mut sighup = signal(SignalKind::hangup()).expect("Failed to install SIGHUP handler");
    let mut sigterm = signal(SignalKind::terminate()).expect("Failed to install SIGTERM handler");
    let mut sigint = signal(SignalKind::interrupt()).expect("Failed to install SIGINT handler");

    let signal_name = tokio::select! {
        _ = sighup.recv() => "SIGHUP",
        _ = sigterm.recv() => "SIGTERM",
        _ = sigint.recv() => "SIGINT",
    };
    tracing::info!(
        uptime_secs = uptime_secs(),
        signal = signal_name,
        "Shutting down"
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn get_listener_binds_an_ephemeral_port() {
        let listener = get_listener(SocketAddr::from(([127, 0, 0, 1], 0)))
            .await
            .expect("bind ephemeral port");
        assert_ne!(listener.local_addr().expect("local addr").port(), 0);
    }
}
