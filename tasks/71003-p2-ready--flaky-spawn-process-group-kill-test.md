The test `phoenix-tools bash::operations::tests::dropping_unregistered_spawn_kills_the_process_group`
is nondeterministic. Running the same compiled test binary repeatedly alternates
between pass (0.00s) and FAIL (5.01s, i.e. it hits a 5s timeout):

    test result: FAILED ... finished in 5.02s
    test result: ok     ... finished in 0.00s
    test result: FAILED ... finished in 5.01s

Surfaced during task 71002 (a system-prompt text change that touches no bash
code), so it is pre-existing and unrelated to that work. It fails the `cargo
test` lane of `./dev.py check` roughly two runs in three on this host, which
makes `check` unreliable as a merge gate.

Likely a race between the drop-triggered process-group kill and the test'
observation of the group being gone. Investigate the wait/poll logic rather
than simply raising the timeout.
