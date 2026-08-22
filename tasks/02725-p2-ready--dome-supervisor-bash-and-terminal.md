Phase 2 of specs/dome (ADR-031). Implement the per-WorkScope sandbox supervisor in Rust and make the bash tool a member.

Scope: REQ-DOME-003 (per-project opt-in setting + persistence), REQ-DOME-004 (one supervisor per WorkScope, created on acquisition and torn down on release), REQ-DOME-005 (ro host rootfs + rw project via pivot_root), REQ-DOME-006 (private PID namespace; teardown reaps every member).

Deliberately share the host network namespace in this phase so nothing that currently works breaks; network isolation is phase 3. The mount/unshare ordering is specified in the SandboxBecomesReady @guidance block of specs/dome/dome.allium, and scripts/dome_spike.py is a working reference implementation of it.

Integration point: crates/phoenix-tools/src/bash/operations.rs spawns via Command::new("bash"); it must join the supervisor when the WorkScope has one.
