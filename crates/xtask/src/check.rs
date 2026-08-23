//! `check`: the single pre-commit / CI gate.
//!
//! A flat, ordered list of steps. Every step runs even after an earlier one
//! fails, so one invocation reports every problem; the exit code is non-zero
//! if any step failed.

use crate::paths::Paths;
use std::process::Command;
use std::time::Instant;

struct Step {
    name: &'static str,
    passed: bool,
    seconds: f64,
}

pub fn run(paths: &Paths) -> Result<(), String> {
    let steps = vec![
        cargo(paths, "cargo fmt", &["fmt", "--all", "--check"]),
        cargo(
            paths,
            "cargo clippy",
            &["clippy", "--all-targets", "--", "-D", "warnings"],
        ),
        cargo_test(paths),
        codegen_is_current(paths),
        pnpm(paths, "tsc", &["run", "typecheck"]),
        pnpm(paths, "eslint", &["run", "lint"]),
        pnpm(paths, "vitest", &["run", "test"]),
    ];

    println!();
    for step in &steps {
        let glyph = if step.passed { '\u{2713}' } else { '\u{2717}' };
        println!("  {glyph} {:<14} {:>6.1}s", step.name, step.seconds);
    }
    if steps.iter().all(|s| s.passed) {
        Ok(())
    } else {
        Err("check failed".to_string())
    }
}

pub fn codegen(paths: &Paths) -> Result<(), String> {
    // ts-rs emits one `export_bindings_*` test per exported type; running them
    // IS the codegen. Discovery is automatic, so a new `#[ts(export)]` type
    // needs no list updated here.
    let step = cargo(
        paths,
        "codegen",
        &["test", "--workspace", "export_bindings"],
    );
    if step.passed {
        Ok(())
    } else {
        Err("codegen failed".to_string())
    }
}

fn cargo(paths: &Paths, name: &'static str, args: &[&str]) -> Step {
    run_step(
        name,
        Command::new("cargo").args(args).current_dir(&paths.root),
    )
}

/// Prefer nextest (parallel test binaries) and fall back to `cargo test`.
fn cargo_test(paths: &Paths) -> Step {
    let has_nextest = Command::new("cargo")
        .args(["nextest", "--version"])
        .current_dir(&paths.root)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    if has_nextest {
        cargo(
            paths,
            "cargo test",
            &["nextest", "run", "--workspace", "--no-fail-fast"],
        )
    } else {
        cargo(paths, "cargo test", &["test", "--workspace"])
    }
}

fn pnpm(paths: &Paths, name: &'static str, args: &[&str]) -> Step {
    run_step(
        name,
        Command::new("pnpm").args(args).current_dir(paths.ui_dir()),
    )
}

/// Fail when a typed SSE struct changed without `cargo x codegen` being re-run.
///
/// `cargo test` above already regenerated `ui/src/generated/`, so a dirty diff
/// there means the committed tree is stale.
fn codegen_is_current(paths: &Paths) -> Step {
    run_step(
        "codegen-fresh",
        Command::new("git")
            .args(["diff", "--exit-code", "--", "ui/src/generated/"])
            .current_dir(&paths.root),
    )
}

fn run_step(name: &'static str, command: &mut Command) -> Step {
    println!("\n\u{25b6} {name}");
    let start = Instant::now();
    let passed = command.status().is_ok_and(|s| s.success());
    Step {
        name,
        passed,
        seconds: start.elapsed().as_secs_f64(),
    }
}
