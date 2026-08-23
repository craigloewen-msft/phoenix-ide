//! Dev-server process control: pid files, port selection, spawn and stop.

use std::io::Write;
use std::net::TcpListener;
use std::path::Path;
use std::process::{Command, Stdio};

/// First free port at or above `start`, scanning at most 64 candidates.
pub fn free_port_from(start: u16) -> Result<u16, String> {
    (start..start.saturating_add(64))
        .find(|port| TcpListener::bind(("127.0.0.1", *port)).is_ok())
        .ok_or_else(|| format!("no free port in {start}..{}", start + 64))
}

pub fn read_pid(pid_file: &Path) -> Option<u32> {
    let pid: u32 = std::fs::read_to_string(pid_file)
        .ok()?
        .trim()
        .parse()
        .ok()?;
    is_running(pid).then_some(pid)
}

pub fn read_port(port_file: &Path) -> Option<u16> {
    std::fs::read_to_string(port_file).ok()?.trim().parse().ok()
}

pub fn is_running(pid: u32) -> bool {
    // `kill -0` is the portable liveness probe; signal 0 performs the
    // permission/existence checks without delivering anything.
    Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// Stop the process group named by `pid_file`, then remove the file.
///
/// Returns whether anything was actually stopped.
pub fn stop(pid_file: &Path, label: &str) -> bool {
    let Some(pid) = read_pid(pid_file) else {
        let _ = std::fs::remove_file(pid_file);
        return false;
    };
    // Negative pid targets the whole group: `spawn_detached` makes each server
    // its own group leader, and killing only the leader would orphan `pnpm`'s
    // child Vite.
    let group = format!("-{pid}");
    let _ = Command::new("kill").args(["-TERM", &group]).status();
    for _ in 0..50 {
        if !is_running(pid) {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    if is_running(pid) {
        let _ = Command::new("kill").args(["-KILL", &group]).status();
    }
    let _ = std::fs::remove_file(pid_file);
    println!("Stopped {label} (pid {pid})");
    true
}

/// Spawn a detached background process writing to `log`, recording its pid.
///
/// The child is made its own process-group leader, so the recorded pid is also
/// the group id — [`stop`] kills the whole group by negating it, and a
/// mismatch there would signal the *caller's* group instead. Being outside the
/// terminal's foreground group is also what makes the server survive the
/// terminal that launched it: SIGHUP goes to the foreground group only.
pub fn spawn_detached(
    mut command: Command,
    log: &Path,
    pid_file: &Path,
    truncate_log: bool,
) -> Result<u32, String> {
    use std::os::unix::process::CommandExt;

    let log_file = std::fs::OpenOptions::new()
        .create(true)
        .append(!truncate_log)
        .write(true)
        .truncate(truncate_log)
        .open(log)
        .map_err(|e| format!("cannot open {}: {e}", log.display()))?;
    let err_file = log_file
        .try_clone()
        .map_err(|e| format!("cannot clone log handle: {e}"))?;

    // stdin=null is load-bearing for Vite: it binds CLI shortcuts whenever
    // stdin is a TTY, which attaches a reader to the launching terminal and
    // takes Vite down when that terminal closes.
    let child = command
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log_file))
        .stderr(Stdio::from(err_file))
        .spawn()
        .map_err(|e| format!("spawn failed: {e}"))?;
    let pid = child.id();

    let mut file = std::fs::File::create(pid_file)
        .map_err(|e| format!("cannot write {}: {e}", pid_file.display()))?;
    writeln!(file, "{pid}").map_err(|e| format!("cannot write pid: {e}"))?;
    Ok(pid)
}

pub fn write_port(port_file: &Path, port: u16) {
    let _ = std::fs::write(port_file, format!("{port}\n"));
}

/// Poll until `port` accepts connections, or the deadline passes.
pub fn wait_for_port(port: u16, timeout: std::time::Duration) -> bool {
    let deadline = std::time::Instant::now() + timeout;
    while std::time::Instant::now() < deadline {
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    false
}
