The test `bash::operations::tests::dropping_unregistered_spawn_kills_the_process_group` in crates/phoenix-tools/src/bash/operations.rs fails on this host (Linux aarch64).

Found incidentally while running `./dev.py check` for task 50010. Confirmed **pre-existing and unrelated** to that task: it fails identically with the working tree stashed (clean tree at commit 04d9a7d1), and the task 50010 changes touch only phoenix-browser session resolution and dev.py.

It fails in ~5.0s, right at what looks like a timeout boundary, which suggests the test waits for a spawned process group to die and the wait expires rather than the kill being wrong. Worth checking whether the assertion is racing a kill that is slow (but correct) on this host versus a genuine process-group leak.

Reproduce:

    cargo test -p phoenix-tools --lib \
      bash::operations::tests::dropping_unregistered_spawn_kills_the_process_group

This currently makes the `cargo test` lane of `./dev.py check` red on aarch64, so it masks other regressions in that lane.
