Phase 6 of specs/project-sandbox (ADR-031). Add cgroup resource limits to the project sandbox.

Out of scope for the containment requirements themselves (specs/project-sandbox/requirements.md names resource limiting as out of scope) -- this task adds it as a separate composable concern: memory, pids, and optionally CPU caps per sandbox, so a runaway `cargo build -j64` or a fork bomb in project code cannot take the host down.

Depends on task 02725 (the supervisor). Requires cgroup v2 delegation to the user session; detect and degrade explicitly the same way ProjectSandboxTier does rather than silently running uncapped.
