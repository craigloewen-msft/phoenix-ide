Phase 5 of specs/project-sandbox (ADR-031). Make toolchain sharing safe: classify writable caches and scope credentials.

Scope: REQ-PSBX-011 and REQ-PSBX-012. This is the sharp edge of the whole feature. Sharing the host toolchain is easy for the binaries (they ride the read-only rootfs bind), but real toolchains write: ~/.cache/uv, ~/.cargo/registry, ~/.rustup, the pnpm store, ~/.npm, ~/.m2, mise/asdf shims. If those are empty per sandbox, the "no re-download" benefit is gone; if they are shared read-write, cross-project write coupling is reintroduced -- exactly what REQ-PSBX-005 exists to prevent.

Three exposures (see the CacheExposure enum in the Allium spec): shared (curated allowlist of content-addressed stores only, where an entry name is derived from its contents so a write cannot change what another sandbox reads), overlaid (host content as ro lowerdir + per-sandbox upperdir -- the default for anything unclassified), private (empty; for anything carrying credentials).

Credential scoping (REQ-PSBX-012): a sandbox sharing $HOME shares ~/.ssh, ~/.aws, ~/.netrc, ~/.config/gh. Process and filesystem containment without this is defeated by the most valuable thing it was meant to protect. Synthetic per-project home + explicit ro-bound allowlist. ExploreReadOnlyPolicy already builds a synthetic home for Explore bash; reuse the shape.
