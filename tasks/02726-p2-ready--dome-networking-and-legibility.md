Phase 3 of specs/dome (ADR-031). Give each sandbox its own network namespace, then re-expose it deliberately.

Scope: REQ-DOME-007 (private netns with loopback, so two projects can both bind localhost:3000), REQ-DOME-008 (proxied egress via pasta, falling back to slirp4netns; the tier detector in phoenix_core::dome already picks the backend), REQ-DOME-009 (discover listeners by polling the sandbox netns rather than requiring the project to declare ports, and forward each to an allocated host port), REQ-DOME-014 (report sandbox status, tier, member count, and port mappings).

Ingress matters because the browser may be on a different machine than the server -- a sandbox-internal port is no more reachable to it than a server-local file path. Surface the sandbox-port to host-port mapping in the UI.

Note the dev host has neither pasta nor slirp4netns installed, so the NoEgress path needs to work and be legible, not just the Full path.
