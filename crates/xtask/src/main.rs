//! Kingdom's dev CLI. Invoked as `cargo x <command>`.

mod check;
mod paths;
mod proc;
mod seed;
mod servers;

use clap::{Parser, Subcommand};
use paths::Paths;

#[derive(Parser)]
#[command(name = "cargo x", about = "Kingdom dev commands")]
struct Cli {
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Build and start Phoenix + Vite
    Up {
        /// Phoenix port (default: first free port from 8042)
        #[arg(long)]
        port: Option<u16>,
        /// Skip seeding an empty database
        #[arg(long)]
        no_seed: bool,
    },
    /// Stop Phoenix and Vite
    Down,
    /// Rebuild Rust and restart Phoenix (Vite keeps running)
    Restart,
    /// Show what is running
    Status,
    /// Run fmt, clippy, tests, codegen guard, and the UI checks
    Check,
    /// Populate an empty dev database with representative conversations
    Seed,
    /// Regenerate ui/src/generated/ from the Rust types
    Codegen,
}

fn main() {
    if let Err(message) = dispatch() {
        eprintln!("error: {message}");
        std::process::exit(1);
    }
}

fn dispatch() -> Result<(), String> {
    let cli = Cli::parse();
    let paths = Paths::discover()?;
    match cli.command {
        Cmd::Up { port, no_seed } => servers::up(&paths, port, no_seed),
        Cmd::Down => {
            servers::down(&paths);
            Ok(())
        }
        Cmd::Restart => servers::restart(&paths),
        Cmd::Status => {
            servers::status(&paths);
            Ok(())
        }
        Cmd::Check => check::run(&paths),
        Cmd::Seed => seed::run(&paths, false),
        Cmd::Codegen => check::codegen(&paths),
    }
}
