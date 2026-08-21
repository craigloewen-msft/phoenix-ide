The phoenix-tools test `bash::operations::tests::dropping_unregistered_spawn_kills_the_process_group` fails on ~4 of every 5 runs on this host, taking a full 5s (the timeout) each time it fails, and passes on the rest.

Reproduced on a clean checkout (changes stashed), so it is unrelated to any in-flight work:

    for i in 1 2 3 4 5; do cargo test -p phoenix-tools dropping_unregistered_spawn_kills_the_process_group; done

The 5.01s duration on every failure points at a wait/poll for the process group to die that is timing out rather than an assertion about the wrong value. Likely a race between dropping the unregistered spawn and observing the group teardown, possibly host- or kernel-dependent.

This makes `./dev.py check` unreliable: the cargo test lane fails for reasons unconnected to the change under test.
