export enum ContainerImages {
  KANIKO = "registry.opencode.de/oci-community/images/l3montree/kaniko:v1.29.0-debug@sha256:4e822783b12ae86940a3216e16912472b23513cb7c0224505ab956262e55991d",
  // every crane call runs the crane of this image (or CRANE_FLAKE): crane compresses the layers on push and when
  // computing a tarball digest, and a different crane or Go version compresses differently, which breaks the bitwise
  // identical GitHub and GitLab builds
  DEVGUARD_SCANNER = "ghcr.io/l3montree-dev/devguard/scanner:v1.22.0",
  GITLAB_RELEASE_CLI = "registry.gitlab.com/gitlab-org/release-cli:latest",
  DOCKER = "docker.io/library/docker:29.10.2@sha256:2e5afaf0dca61bfd7da2939d4d446772b9fdcd2f9da0d18a4613d4a454dfb30c",
}

// for jobs which run in nix instead of docker - the same crane derivation as in ContainerImages.DEVGUARD_SCANNER, so
// both must be pinned to the same devguard release (devguard-maint release ci-components does that)
export const CRANE_FLAKE = "github:l3montree-dev/devguard/v1.22.0#crane";
export const DEVGUARD_SCANNER_FLAKE = "github:l3montree-dev/devguard/v1.22.0#devguardScanner";
