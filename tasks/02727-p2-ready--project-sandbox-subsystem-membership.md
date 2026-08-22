Phase 4 of specs/project-sandbox (ADR-031). Close the sandbox bypasses: make every process-spawning subsystem a member.

Scope: REQ-PSBX-013. A single subsystem left outside is a complete bypass -- a shell obtained through it has exactly the unrestricted access the sandbox exists to remove. Where a subsystem cannot be made a member, disable it for that project rather than run it outside, and make the disablement visible.

Subsystems and their known sharp edges:
- crates/phoenix-terminal/src/spawn.rs -- PTY child joins the supervisor.
- crates/phoenix-tools/src/tmux/* -- the tmux *server* must start inside the sandbox, not just the panes, or panes escape it. Its socket path must live somewhere visible from inside the pivoted root.
- crates/phoenix-browser -- headless Chrome inside the sandbox can reach the project localhost:3000 (desirable) but needs /dev/shm and a wider syscall surface; decide deliberately rather than by default.
