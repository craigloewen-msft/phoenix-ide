# Fix browser tool launch on Linux aarch64 (and stop hiding the real failure)

## Symptom

Every `browser_*` tool fails at launch on this host:

```
Failed to get browser: Failed to launch browser: Fetcher config error:
OS linux aarch64 is not supported
```

## Investigation

`BrowserSession::new()` (`crates/phoenix-browser/src/session.rs`) has a
four-step resolution chain:

1. `PHOENIX_CHROME_EXECUTABLE` env override
2. System Chrome via chromiumoxide's own lookup
3. Cached browsers (`cached_browser_candidates()` — Playwright, Puppeteer,
   Phoenix, chromiumoxide caches)
4. `BrowserFetcher` download

Established facts on this host:

- A **valid native aarch64 Chromium exists** at
  `~/.cache/ms-playwright/chromium-1234/chrome-linux/chrome`
  (`ELF 64-bit ... ARM aarch64`, mode `0755`). Step 3's roots already
  include `~/.cache/ms-playwright`, and the path is within the
  `max_depth = 4` walk — so step 3 *should* have produced a candidate.
- No Chrome/Chromium on `PATH`, and `/opt/pw-browsers` does not exist,
  so steps 1 and 2 legitimately fail.
- chromiumoxide's `BrowserFetcher` has **no `linux/aarch64` platform
  entry**, so step 4 can never succeed on this architecture. Its error
  is the one the user sees.
- `_classify_browser_env()` in `dev.py` (which sets
  `PHOENIX_CHROME_EXECUTABLE` from exactly these cache dirs, and would
  make step 1 succeed) is called **only from `cmd_check`, gated on
  `cargo_active`** — never from `cmd_up`. So the dev server that actually
  serves the browser tool at runtime starts without the override.

## Two distinct defects

**A. Error reporting loses every prior attempt.** Steps 1–3 log their
failures at `info`/`warn` and are then discarded; the returned error is
always step 4's. On aarch64 that final error is not just unhelpful, it is
actively misleading — it names an unsupported-platform condition when the
real question is why the three local-discovery steps came up empty. This
is a capability-gap-silenced-into-noise problem, and it is what made this
take an investigation rather than one log read.

**B. `./dev.py up` doesn't classify Chrome.** The classification logic
already exists and already knows how to find this exact binary. It is
simply not wired into the server-start path.

## Plan

1. **Aggregate the resolution failures.** Make `BrowserSession::new()`
   collect a per-step outcome and, when all steps fail, return a
   `BrowserError::ChromeNotAvailable` whose message lists each step, what
   was tried, and why it failed. Replace the current behaviour of
   returning only step 4's error. Prefer a small owned enum for step
   identity over ad-hoc format strings so a new step cannot be added
   without appearing in the report.

2. **Make step 4 structurally unreachable on unsupported platforms.**
   The fetcher cannot work on `linux/aarch64`. Detect this before
   attempting the download and record it as a *skipped* step with a
   pointer to the real remedy (install Chromium, or set
   `PHOENIX_CHROME_EXECUTABLE`), instead of letting a config error
   masquerade as the root cause.

3. **Determine why step 3 yielded nothing here and fix it.** The binary
   is present, executable, and in range of the walk, so one of these is
   true and must be established before writing the fix — do not guess:
   - `PhoenixRuntimeEnvironment::detect()` resolved a different `home`
     for the server process than the invoking shell's `$HOME`;
   - the candidate *was* found but `launch_and_init` failed for a
     separate reason (user-data-dir, `/dev/shm`, sandbox) that step 1's
     aggregated report will now reveal;
   - a walk/filter bug in `collect_browser_executables`.
   With defect A fixed, the logs answer this directly. Reproduce by
   invoking a `browser_*` tool against the running dev server and reading
   the aggregated error.

4. **Call `_classify_browser_env()` from the server-start path in
   `dev.py`**, not only from `cmd_check`'s cargo lanes, so `./dev.py up`
   and `restart` export `PHOENIX_CHROME_EXECUTABLE` when a usable
   Chromium is on the box. Keep the existing print discipline: silent on
   the happy path, print only when classification changes behaviour.
   Note this makes step 1 succeed here, which would mask defect A — so
   land steps 1–3 first and verify the aggregated error independently.

5. **Note on `cached_browser_candidates`:** `candidates.dedup()` removes
   only *adjacent* duplicates. Harmless today, but if the roots list
   grows overlapping entries it silently retries the same path. Sort
   before dedup or use a set.

## Verification

- With no Chromium reachable and no override, a `browser_*` call reports
  all four steps and their individual reasons, and does not blame the
  fetcher's platform table as the root cause.
- On this aarch64 host with the Playwright Chromium present,
  `browser_navigate` to a local URL succeeds via the dev server started
  by `./dev.py up`, with no manual env var.
- `PHOENIX_CHROME_EXECUTABLE` continues to take precedence when set.
- Unit coverage for the aggregated-error construction and for the
  unsupported-fetcher-platform skip, neither of which needs a real
  browser. Existing `require_chrome!`-gated tests stay untouched.
- `./dev.py check`.

## Scope

Out of scope: adding an aarch64 download source to the fetcher, and any
change to the browser tool surface or `specs/browser-tool` requirements.
This task restores launch on an architecture where a local Chromium
already exists and makes the failure mode legible.
