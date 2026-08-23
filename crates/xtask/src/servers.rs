//! `up` / `down` / `restart` / `status`: the dev server lifecycle.

use crate::paths::{Paths, DEFAULT_PHOENIX_PORT, DEFAULT_VITE_PORT};
use crate::proc;
use std::process::Command;
use std::time::Duration;

/// Build the release binary the dev servers run.
pub fn build(paths: &Paths) -> Result<(), String> {
    println!("Building phoenix_ide (release)...");
    let status = Command::new("cargo")
        .args(["build", "--release", "--bin", "phoenix_ide"])
        .current_dir(&paths.root)
        .status()
        .map_err(|e| format!("cargo build failed to start: {e}"))?;
    if !status.success() {
        return Err("cargo build failed".to_string());
    }
    Ok(())
}

pub fn start_phoenix(paths: &Paths, port: u16) -> Result<(), String> {
    if let Some(pid) = proc::read_pid(&paths.phoenix_pid()) {
        println!("Phoenix already running (pid {pid})");
        return Ok(());
    }
    let binary = paths.binary();
    if !binary.exists() {
        return Err(format!("binary not found: {}", binary.display()));
    }
    let db = paths.db();
    if let Some(parent) = db.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create db dir: {e}"))?;
    }

    let mut cmd = Command::new(&binary);
    cmd.current_dir(&paths.root)
        .env("PHOENIX_PORT", port.to_string())
        .env("PHOENIX_DB_PATH", &db)
        // Loopback only: the dev server runs an agent that executes arbitrary
        // commands and has no password, so it must not be network-reachable.
        .env("PHOENIX_BIND_ADDR", "127.0.0.1")
        .env("PHOENIX_LOG_FILE", paths.phoenix_log())
        .env("PHOENIX_LOG_STDOUT", "false");
    if std::env::var_os("RUST_LOG").is_none() {
        cmd.env(
            "RUST_LOG",
            "phoenix_ide=debug,phoenix_llm=debug,tower_http=debug",
        );
    }

    let pid = proc::spawn_detached(cmd, &paths.phoenix_log(), &paths.phoenix_pid(), true)?;
    if !proc::wait_for_port(port, Duration::from_secs(30)) {
        proc::stop(&paths.phoenix_pid(), "Phoenix");
        return Err(format!(
            "Phoenix did not bind port {port} — see {}",
            paths.phoenix_log().display()
        ));
    }
    proc::write_port(&paths.phoenix_port(), port);
    println!("Started Phoenix (pid {pid}, port {port})");
    println!("  Database: {}", db.display());
    Ok(())
}

/// Whether the running server speaks TLS on `port`.
///
/// Probed rather than derived from config: the server decides its own scheme
/// from `PHOENIX_TLS` in the dotenv files it loads itself, so the only
/// authoritative answer comes from the socket. A plaintext request to a TLS
/// listener gets no HTTP response back.
fn serves_tls(port: u16) -> bool {
    use std::io::{Read, Write};
    let Ok(mut stream) = std::net::TcpStream::connect(("127.0.0.1", port)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    if stream.write_all(b"GET /version HTTP/1.0\r\n\r\n").is_err() {
        return false;
    }
    let mut head = [0u8; 5];
    match stream.read(&mut head) {
        Ok(n) if n > 0 => !head.starts_with(b"HTTP"),
        _ => true,
    }
}

pub fn start_vite(paths: &Paths, port: u16, phoenix_port: u16) -> Result<(), String> {
    if let Some(pid) = proc::read_pid(&paths.vite_pid()) {
        println!("Vite already running (pid {pid})");
        return Ok(());
    }
    ensure_ui_deps(paths)?;

    let mut cmd = Command::new("pnpm");
    cmd.args([
        "run",
        "dev",
        "--port",
        &port.to_string(),
        "--strictPort",
        "--host",
        "127.0.0.1",
    ])
    .current_dir(paths.ui_dir())
    .env("VITE_API_PORT", phoenix_port.to_string());
    if serves_tls(phoenix_port) {
        // The backend's cert is self-signed, so the proxy must not verify it.
        cmd.env("VITE_API_SCHEME", "https")
            .env("VITE_API_PROXY_SECURE", "false");
    }

    let pid = proc::spawn_detached(cmd, &paths.vite_log(), &paths.vite_pid(), false)?;
    if !proc::wait_for_port(port, Duration::from_secs(60)) {
        proc::stop(&paths.vite_pid(), "Vite");
        return Err(format!(
            "Vite did not bind port {port} — see {}",
            paths.vite_log().display()
        ));
    }
    proc::write_port(&paths.vite_port(), port);
    println!("Started Vite (pid {pid}, port {port})");
    Ok(())
}

fn ensure_ui_deps(paths: &Paths) -> Result<(), String> {
    if paths.ui_dir().join("node_modules").is_dir() {
        return Ok(());
    }
    println!("Installing UI dependencies...");
    let status = Command::new("pnpm")
        .arg("install")
        .current_dir(paths.ui_dir())
        .status()
        .map_err(|e| format!("pnpm install failed to start: {e}"))?;
    if !status.success() {
        return Err("pnpm install failed".to_string());
    }
    Ok(())
}

pub fn up(paths: &Paths, port: Option<u16>, no_seed: bool) -> Result<(), String> {
    build(paths)?;

    let phoenix_port = match (proc::read_pid(&paths.phoenix_pid()), port) {
        (Some(_), _) => proc::read_port(&paths.phoenix_port()).unwrap_or(DEFAULT_PHOENIX_PORT),
        (None, Some(explicit)) => explicit,
        (None, None) => proc::free_port_from(DEFAULT_PHOENIX_PORT)?,
    };

    // Seed before Phoenix starts: a live runtime owns the database and would
    // overwrite offline writes at its next checkpoint.
    if !no_seed && proc::read_pid(&paths.phoenix_pid()).is_none() {
        crate::seed::run(paths, true)?;
    }

    start_phoenix(paths, phoenix_port)?;

    let vite_port = match proc::read_pid(&paths.vite_pid()) {
        Some(_) => proc::read_port(&paths.vite_port()).unwrap_or(DEFAULT_VITE_PORT),
        None => proc::free_port_from(DEFAULT_VITE_PORT.max(phoenix_port + 1))?,
    };
    start_vite(paths, vite_port, phoenix_port)?;

    println!();
    let api_scheme = if serves_tls(phoenix_port) {
        "https"
    } else {
        "http"
    };
    println!("Ready! UI:  http://localhost:{vite_port}");
    println!("       API: {api_scheme}://localhost:{phoenix_port}");
    println!("       Log: {}", paths.phoenix_log().display());
    Ok(())
}

pub fn down(paths: &Paths) {
    let stopped =
        proc::stop(&paths.vite_pid(), "Vite") | proc::stop(&paths.phoenix_pid(), "Phoenix");
    if !stopped {
        println!("Nothing running");
    }
}

pub fn restart(paths: &Paths) -> Result<(), String> {
    let port = proc::read_port(&paths.phoenix_port()).unwrap_or(DEFAULT_PHOENIX_PORT);
    build(paths)?;
    proc::stop(&paths.phoenix_pid(), "Phoenix");
    start_phoenix(paths, port)?;
    let scheme = if serves_tls(port) { "https" } else { "http" };
    println!("Phoenix restarted on {scheme}://localhost:{port}");
    Ok(())
}

pub fn status(paths: &Paths) {
    println!("Worktree: {}", paths.root.display());
    println!("  Database: {}", paths.db().display());
    println!();
    report(
        "Phoenix",
        proc::read_pid(&paths.phoenix_pid()),
        proc::read_port(&paths.phoenix_port()),
    );
    report(
        "Vite   ",
        proc::read_pid(&paths.vite_pid()),
        proc::read_port(&paths.vite_port()),
    );
}

fn report(label: &str, pid: Option<u32>, port: Option<u16>) {
    match (pid, port) {
        (Some(pid), Some(port)) => {
            let scheme = if serves_tls(port) { "https" } else { "http" };
            println!("{label}: running (pid {pid}, {scheme}://localhost:{port})");
        }
        (Some(pid), None) => println!("{label}: running (pid {pid})"),
        (None, _) => println!("{label}: stopped"),
    }
}
