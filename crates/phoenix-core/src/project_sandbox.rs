//! Per-project sandbox ("jail") host-capability detection.
//!
//! REQ-PSBX-001 / REQ-PSBX-002. Probed once at server startup alongside
//! [`crate::platform::PlatformCapability`], which answers a different question:
//! `PlatformCapability` asks whether a *single command* can be wrapped in a
//! `nono` sandbox, while this module asks whether a *long-lived project domain*
//! (its own PID, mount, and network namespaces) can be created and joined.
//!
//! Detection is pure inspection — kernel knobs and `PATH` lookups. It never
//! creates a namespace, so it is safe to run in the long-running server
//! process.

use std::fmt;
use std::path::Path;

/// Why the jail is unavailable on this host.
///
/// A typed reason rather than a string: the UI renders it, and a future
/// remediation hint ("install `pasta`") must key off the discriminant, not off
/// prose that would drift.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JailUnavailable {
    /// Namespaces are a Linux kernel feature; there is no equivalent elsewhere.
    NotLinux { platform: &'static str },
    /// The kernel forbids unprivileged user namespaces, so nothing else can be
    /// unshared without root.
    UserNamespacesDisabled,
    /// `util-linux` is not installed, so the jail cannot be entered.
    MissingTool { tool: &'static str },
}

impl fmt::Display for JailUnavailable {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotLinux { platform } => write!(
                f,
                "project sandboxing requires Linux namespaces; this host is {platform}"
            ),
            Self::UserNamespacesDisabled => f.write_str(
                "unprivileged user namespaces are disabled in this kernel (user.max_user_namespaces = 0)",
            ),
            Self::MissingTool { tool } => {
                write!(f, "`{tool}` is not on PATH (install util-linux)")
            }
        }
    }
}

/// How a jailed project reaches the network beyond its own loopback.
///
/// A jailed project always gets a private loopback — that is what makes
/// `localhost:3000` project-scoped. Egress is the separable question of whether
/// it can also reach the outside world.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EgressBackend {
    /// `pasta` (passt): userspace TCP/IP, no extra privilege, preferred.
    Pasta,
    /// `slirp4netns`: older userspace TCP/IP, same idea, slower.
    Slirp4netns,
}

impl EgressBackend {
    /// The executable name looked up on `PATH`.
    #[must_use]
    pub fn tool(self) -> &'static str {
        match self {
            Self::Pasta => "pasta",
            Self::Slirp4netns => "slirp4netns",
        }
    }

    /// Backends in preference order.
    const PREFERENCE: [Self; 2] = [Self::Pasta, Self::Slirp4netns];
}

/// What a jailed project gets on this host.
///
/// The variants are ordered by capability, and each carries what a caller needs
/// to act: `Full` names the egress backend to launch, `NoEgress` and
/// `Unavailable` name the reason to surface. There is deliberately no
/// "available but unspecified" state — a silent downgrade would be
/// indistinguishable from a working jail until a network call failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProjectSandboxTier {
    /// Private PID/mount/net/UTS/IPC namespaces plus proxied network egress.
    Full { egress: EgressBackend },
    /// Namespaces available, but nothing on this host can proxy egress, so a
    /// jailed project cannot reach the internet.
    NoEgress,
    /// The jail cannot be created at all.
    Unavailable { reason: JailUnavailable },
}

impl ProjectSandboxTier {
    /// Probe the current host. Called once at server startup.
    #[must_use]
    pub fn detect() -> Self {
        Self::detect_with(&HostProbe)
    }

    /// Detection against an injected probe. Exists so tests can exercise every
    /// tier without depending on the host they run on.
    #[must_use]
    pub fn detect_with(probe: &dyn JailProbe) -> Self {
        if !probe.is_linux() {
            return Self::Unavailable {
                reason: JailUnavailable::NotLinux {
                    platform: probe.platform_name(),
                },
            };
        }
        if !probe.user_namespaces_enabled() {
            return Self::Unavailable {
                reason: JailUnavailable::UserNamespacesDisabled,
            };
        }
        // `unshare` creates the jail; `nsenter` joins it. Without both, a jail
        // could be created that no later tool call could enter.
        for tool in ["unshare", "nsenter"] {
            if !probe.has_tool(tool) {
                return Self::Unavailable {
                    reason: JailUnavailable::MissingTool { tool },
                };
            }
        }
        EgressBackend::PREFERENCE
            .into_iter()
            .find(|backend| probe.has_tool(backend.tool()))
            .map_or(Self::NoEgress, |egress| Self::Full { egress })
    }

    /// Whether a project may be jailed at all.
    #[must_use]
    pub fn is_available(&self) -> bool {
        !matches!(self, Self::Unavailable { .. })
    }

    /// One line for the UI. Every tier explains itself, including the good ones
    /// — a user who enabled the jail needs to know egress is off *before* a
    /// `cargo fetch` fails inside it.
    #[must_use]
    pub fn summary(&self) -> String {
        match self {
            Self::Full { egress } => format!(
                "project sandbox available with proxied network egress via `{}`",
                egress.tool()
            ),
            Self::NoEgress => format!(
                "project sandbox available, but jailed projects cannot reach the network: install {} to enable egress",
                EgressBackend::PREFERENCE
                    .map(|b| format!("`{}`", b.tool()))
                    .join(" or "),
            ),
            Self::Unavailable { reason } => format!("project sandbox unavailable: {reason}"),
        }
    }
}

/// The host facts detection depends on, behind a trait so tests need not run on
/// a host with any particular configuration.
pub trait JailProbe {
    fn is_linux(&self) -> bool;
    fn platform_name(&self) -> &'static str;
    fn user_namespaces_enabled(&self) -> bool;
    fn has_tool(&self, tool: &str) -> bool;
}

/// Reads the real host.
pub struct HostProbe;

impl JailProbe for HostProbe {
    fn is_linux(&self) -> bool {
        cfg!(target_os = "linux")
    }

    fn platform_name(&self) -> &'static str {
        std::env::consts::OS
    }

    fn user_namespaces_enabled(&self) -> bool {
        // Absent knob means the kernel was built without the limit, which is
        // permissive; a present knob reading 0 is the distro opt-out.
        let knob = Path::new("/proc/sys/user/max_user_namespaces");
        std::fs::read_to_string(knob).map_or(!knob.exists(), |raw| {
            raw.trim().parse::<u64>().is_ok_and(|max| max > 0)
        })
    }

    fn has_tool(&self, tool: &str) -> bool {
        let Some(path) = std::env::var_os("PATH") else {
            return false;
        };
        std::env::split_paths(&path).any(|dir| dir.join(tool).is_file())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeProbe {
        linux: bool,
        userns: bool,
        tools: Vec<&'static str>,
    }

    impl FakeProbe {
        fn capable() -> Self {
            Self {
                linux: true,
                userns: true,
                tools: vec!["unshare", "nsenter", "pasta"],
            }
        }
    }

    impl JailProbe for FakeProbe {
        fn is_linux(&self) -> bool {
            self.linux
        }
        fn platform_name(&self) -> &'static str {
            "macos"
        }
        fn user_namespaces_enabled(&self) -> bool {
            self.userns
        }
        fn has_tool(&self, tool: &str) -> bool {
            self.tools.contains(&tool)
        }
    }

    #[test]
    fn full_tier_prefers_pasta_over_slirp4netns() {
        let mut probe = FakeProbe::capable();
        probe.tools.push("slirp4netns");
        assert_eq!(
            ProjectSandboxTier::detect_with(&probe),
            ProjectSandboxTier::Full {
                egress: EgressBackend::Pasta
            },
        );
    }

    #[test]
    fn slirp4netns_is_the_fallback_backend() {
        let probe = FakeProbe {
            tools: vec!["unshare", "nsenter", "slirp4netns"],
            ..FakeProbe::capable()
        };
        assert_eq!(
            ProjectSandboxTier::detect_with(&probe),
            ProjectSandboxTier::Full {
                egress: EgressBackend::Slirp4netns
            },
        );
    }

    #[test]
    fn no_egress_backend_degrades_to_no_egress_not_unavailable() {
        let probe = FakeProbe {
            tools: vec!["unshare", "nsenter"],
            ..FakeProbe::capable()
        };
        let tier = ProjectSandboxTier::detect_with(&probe);
        assert_eq!(tier, ProjectSandboxTier::NoEgress);
        assert!(tier.is_available(), "a jail without egress is still a jail");
    }

    #[test]
    fn missing_nsenter_is_unavailable_even_though_unshare_exists() {
        // A jail that can be created but not joined is useless: every tool call
        // after creation needs to enter it.
        let probe = FakeProbe {
            tools: vec!["unshare", "pasta"],
            ..FakeProbe::capable()
        };
        assert_eq!(
            ProjectSandboxTier::detect_with(&probe),
            ProjectSandboxTier::Unavailable {
                reason: JailUnavailable::MissingTool { tool: "nsenter" }
            },
        );
    }

    #[test]
    fn disabled_user_namespaces_is_unavailable() {
        let probe = FakeProbe {
            userns: false,
            ..FakeProbe::capable()
        };
        assert_eq!(
            ProjectSandboxTier::detect_with(&probe),
            ProjectSandboxTier::Unavailable {
                reason: JailUnavailable::UserNamespacesDisabled
            },
        );
    }

    #[test]
    fn non_linux_is_unavailable() {
        let probe = FakeProbe {
            linux: false,
            ..FakeProbe::capable()
        };
        let tier = ProjectSandboxTier::detect_with(&probe);
        assert!(!tier.is_available());
        assert!(tier.summary().contains("macos"));
    }

    #[test]
    fn every_tier_explains_itself() {
        for tier in [
            ProjectSandboxTier::Full {
                egress: EgressBackend::Pasta,
            },
            ProjectSandboxTier::NoEgress,
            ProjectSandboxTier::Unavailable {
                reason: JailUnavailable::UserNamespacesDisabled,
            },
        ] {
            assert!(
                !tier.summary().is_empty(),
                "a tier with no explanation is a silent downgrade"
            );
        }
    }

    #[test]
    fn host_detection_does_not_panic() {
        let _ = ProjectSandboxTier::detect().summary();
    }
}
