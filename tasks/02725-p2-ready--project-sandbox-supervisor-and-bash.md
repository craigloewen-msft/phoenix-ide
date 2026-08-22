Phase 2 of specs/project-sandbox (ADR-031). Implement the per-WorkScope sandbox supervisor in Rust and make the bash tool a member.

Scope: REQ-PSBX-003 (per-project opt-in setting + persistence), REQ-PSBX-004 (one supervisor per WorkScope, created on acquisition and torn down on release), REQ-PSBX-005 (ro host rootfs + rw project via pivot_root), REQ-PSBX-006 (private PID namespace; teardown reaps every member).

Deliberately share the host network namespace in this phase so nothing that currently works breaks; network isolation is phase 3. The mount/unshare ordering is specified in the SandboxBecomesReady @guidance block of specs/project-sandbox/project-sandbox.allium, and scripts/project_jail_spike.py is a working reference implementation of it.

Integration point: crates/phoenix-tools/src/bash/operations.rs spawns via Command::new("bash"); it must join the supervisor when the WorkScope has one.
