import { defineInputsGitLab, defineJobGitLab } from "../lib/JobBuilderGitLab";
import { defineInputsGitHub, defineJobGitHub } from "../lib/JobBuilderGitHub";
import { InputGroups, Inputs, Secrets } from "./inputs";
import { ACTIONS_CHECKOUT, ACTIONS_UPLOAD_ARTIFACT, CACHIX_INSTALL_NIX_ACTION } from "../actions-versions";
import { GitHubReusableSteps } from "../github-resusable-steps";
import { CRANE_FLAKE, DEVGUARD_SCANNER_FLAKE } from "../container-image-versions";

// Job 1: generate image tag (Nix variant - uses scanner:main directly)
export const BuildNixGenerateTagJobInputs = defineInputsGitLab({
  runner_tags: Inputs.runner_tags,
  stage: {
    ...Inputs.stage,
    default: "oci-image" as const,
  },
  job_suffix: Inputs.job_suffix,
  git_strategy: {
    ...Inputs.git_strategy,
    default: "fetch" as const,
  },
  pull_policy: Inputs.pull_policy,
  allow_failure: Inputs.allow_failure,
  needs: Inputs.needs,
  dependencies: Inputs.dependencies,
  devguard_artifact_name: Inputs.devguard_artifact_name,
  image_suffix: Inputs.image_suffix,
  image_variant: Inputs.image_variant,
  architecture: Inputs.architecture,
  image_path: Inputs.image_path,
  upstream_version: Inputs.upstream_version,
});

export const BuildNixGenerateTagTemplate = defineJobGitLab(BuildNixGenerateTagJobInputs, (inputValues) => ({
  name: `devguard:generate_tag${inputValues.job_suffix}`,
  job: {
    tags: inputValues.runner_tags,
    stage: inputValues.stage,
    allow_failure: inputValues.allow_failure,
    needs: inputValues.needs,
    dependencies: inputValues.dependencies,
    variables: {
      GIT_STRATEGY: inputValues.git_strategy,
      IMAGE_SUFFIX: inputValues.image_suffix,
      DEVGUARD_ARTIFACT_NAME: `${inputValues.devguard_artifact_name}`,
    },
    image: {
      name: "ghcr.io/l3montree-dev/devguard/scanner:main",
      pull_policy: inputValues.pull_policy,
    },
    script: [
      `devguard-scanner generate-tag --imageSuffix "$IMAGE_SUFFIX" --imageVariant "${inputValues.image_variant}" --architecture "${inputValues.architecture}" --imagePath "${inputValues.image_path}" --ref "$CI_COMMIT_REF_NAME" --upstreamVersion "${inputValues.upstream_version}" >> generate_tag_${inputValues.upstream_version}_${inputValues.architecture}.env`,
      `cat generate_tag_${inputValues.upstream_version}_${inputValues.architecture}.env`,
    ],
    artifacts: {
      reports: {
        dotenv: `generate_tag_${inputValues.upstream_version}_${inputValues.architecture}.env`,
      },
      paths: [`generate_tag_${inputValues.upstream_version}_${inputValues.architecture}.env`],
    },
  },
}));

// Job 2: build OCI image using Nix (dockerTools.buildLayeredImage)
export const BuildNixJobInputs = defineInputsGitLab({
  runner_tags: Inputs.runner_tags,
  stage: {
    ...Inputs.stage,
    default: "oci-image" as const,
  },
  job_suffix: Inputs.job_suffix,
  allow_failure: Inputs.allow_failure,
  needs: Inputs.needs,
  dependencies: Inputs.dependencies,
  image: {
    ...Inputs.image,
    default: "image.tar" as const,
  },
  nix_target: Inputs.nix_target,
  ...InputGroups.nixCache,

  ...InputGroups.registry,
  registry_password: Inputs.registry_password,
  image_tag: {
    ...Inputs.image_tag,
    default: "$IMAGE_TAG" as const,
  },
  push_image: Inputs.push_image,
});

export const BuildNixJobInputsGitHub = defineInputsGitHub({
  image_name: {
    description: "Full OCI image name without tag (e.g. ghcr.io/org/repo/image)" as const,
    type: "string" as const,
  },
  image_suffix: Inputs.image_suffix,
  nix_target: Inputs.nix_target,
  ...InputGroups.nixCache,
  nix_version: {
    description: "Pinned Nix version for deterministic builds (must match other CI systems)" as const,
    default: "2.34.4" as const,
    type: "string" as const,
  },
  architecture: {
    ...Inputs.architecture,
    default: "" as const,
  },
  runner: {
    description: "GitHub Actions runner label to use (e.g. ubuntu-latest, ubuntu-24.04-arm)" as const,
    default: "ubuntu-latest" as const,
    type: "string" as const,
  },
  is_tag: Inputs.is_tag,
  upstream_version: Inputs.upstream_version,
});

export const BuildNixTemplateGitHub = defineJobGitHub(BuildNixJobInputsGitHub, (inputValues) => ({
  name: "devguard:build-nix",
  secrets: {
    "nix-cache-secret-key": {
      description: "Nix binary cache signing secret key.",
      required: false,
    },
    "nix-cache-aws-access-key-id": {
      description: "AWS access key ID for the Nix S3 cache.",
      required: false,
    },
    "nix-cache-aws-secret-access-key": {
      description: "AWS secret access key for the Nix S3 cache.",
      required: false,
    },
    "submodule-ssh-key": Secrets["submodule-ssh-key"],
  },
  job: {
    "runs-on": inputValues.runner,
    // the build runs code of the built project - it must not get an id-token or write access.
    // Provenance is created by the separate provenance job from the uploaded image
    permissions: {
      contents: "read",
    },
    steps: [
      GitHubReusableSteps.SetupSubmoduleSsh,
      {
        name: "Checkout code",
        uses: ACTIONS_CHECKOUT,
        with: {
          "fetch-depth": 0,
          "persist-credentials": false,
          submodules: "recursive",
        },
      },
      {
        name: "Install Nix",
        uses: CACHIX_INSTALL_NIX_ACTION,
        with: {
          install_url: `\${{ format('https://releases.nixos.org/nix/nix-{0}/install', inputs.nix_version) }}`,
          extra_nix_config: `experimental-features = nix-command flakes
\${{ inputs.nix_cache_substituter != '' && format('substituters = https://cache.nixos.org {0}', inputs.nix_cache_substituter) || '' }}
\${{ inputs.nix_cache_public_key != '' && format('trusted-public-keys = cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY= {0}', inputs.nix_cache_public_key) || '' }}`,
        },
      },
      {
        name: "Install crane and devguard-scanner",
        run: `nix profile install ${CRANE_FLAKE} ${DEVGUARD_SCANNER_FLAKE}`,
      },
      {
        name: "Write Nix cache secret key",
        if: `inputs.nix_cache_s3_endpoint != ''`,
        run: `echo "\${{ secrets.nix-cache-secret-key }}" > /tmp/nix-cache-priv-key.pem`,
      },
      {
        name: "Build OCI image with Nix",
        env: {
          NIX_TARGET: `${ inputValues.nix_target }`,
          NIX_IMPURE: `${ inputValues.nix_impure }`,
        } as Record<string, string>,
        run: `nix build .#$NIX_TARGET $([ "$NIX_IMPURE" = "true" ] && echo --impure)`,
      },
      {
        name: "Push build results to Nix cache",
        if: `inputs.nix_cache_s3_endpoint != ''`,
        env: {
          AWS_ACCESS_KEY_ID: `\${{ secrets.nix-cache-aws-access-key-id }}`,
          AWS_SECRET_ACCESS_KEY: `\${{ secrets.nix-cache-aws-secret-access-key }}`,
          NIX_CACHE_S3_BUCKET: `${ inputValues.nix_cache_s3_bucket }`,
          NIX_CACHE_S3_ENDPOINT: `${ inputValues.nix_cache_s3_endpoint }`,
          NIX_CACHE_REGION: `${ inputValues.nix_cache_region }`,
        } as Record<string, string>,
        run: `mkdir -p ~/.aws
echo "[profile nix-cache]" >> ~/.aws/config
echo "s3.addressing_style = path" >> ~/.aws/config
nix copy $(nix-store -qR $(readlink result)) \\
  --to "s3://$NIX_CACHE_S3_BUCKET?endpoint=$NIX_CACHE_S3_ENDPOINT&region=$NIX_CACHE_REGION&scheme=https&profile=nix-cache&secret-key=/tmp/nix-cache-priv-key.pem" || true`,
      },
      {
        name: "Prepare image.tar",
        run: `gunzip -c "$(readlink -f result)" > image.tar`,
      },
      {
        name: "Get image digest",
        run: `crane digest --tarball=image.tar > image-digest.txt`,
      },
      {
        name: "Upload oci-image artifact",
        uses: ACTIONS_UPLOAD_ARTIFACT,
        with: {
          name: `oci-image${ inputValues.image_suffix }`,
          path: "image.tar",
        },
      },
      {
        name: "Set image tag",
        id: "set-image-tag",
        env: {
          IMAGE_NAME: inputValues.image_name,
          ARCHITECTURE: inputValues.architecture,
          IS_TAG: inputValues.is_tag,
          UPSTREAM_VERSION: inputValues.upstream_version,
        } as Record<string, string>,
        run: `devguard-scanner generate-tag \\
  --imagePath="$IMAGE_NAME" \\
  --ref="$GITHUB_REF_NAME" \\
  --isTag=$IS_TAG \\
  --architecture="$ARCHITECTURE" \\
  --upstreamVersion="$UPSTREAM_VERSION" \\
  >> image-tag-env.txt
IMAGE_TAG=$(grep '^IMAGE_TAG=' image-tag-env.txt | cut -d= -f2-)
ARTIFACT_NAME=$(grep '^ARTIFACT_NAME=' image-tag-env.txt | cut -d= -f2-)
ARTIFACT_URL_ENCODED=$(grep '^ARTIFACT_URL_ENCODED=' image-tag-env.txt | cut -d= -f2-)
echo "$IMAGE_TAG" > image-tag.txt
echo "$ARTIFACT_NAME" > artifact-purl.txt
echo "$ARTIFACT_URL_ENCODED" > artifact-purl-safe.txt
echo "IMAGE_TAG=$IMAGE_TAG" >> "$GITHUB_ENV"
echo "ARTIFACT_NAME=$ARTIFACT_NAME" >> "$GITHUB_ENV"`,
      },
      {
        name: "Upload image-tag artifact",
        uses: ACTIONS_UPLOAD_ARTIFACT,
        with: {
          name: `image-tag${ inputValues.image_suffix }`,
          path: "image-tag.txt",
        },
      },
      {
        name: "Upload image-digest artifact",
        uses: ACTIONS_UPLOAD_ARTIFACT,
        with: {
          name: `image-digest${ inputValues.image_suffix }`,
          path: "image-digest.txt",
        },
      },
      {
        name: "Upload artifact-purl artifact",
        uses: ACTIONS_UPLOAD_ARTIFACT,
        with: {
          name: `artifact-purl${ inputValues.image_suffix }`,
          path: "artifact-purl.txt",
        },
      },
      {
        name: "Upload artifact-purl-safe artifact",
        uses: ACTIONS_UPLOAD_ARTIFACT,
        with: {
          name: `artifact-purl-safe${ inputValues.image_suffix }`,
          path: "artifact-purl-safe.txt",
        },
      },
    ],
  },
}));

export const BuildNixTemplate = defineJobGitLab(BuildNixJobInputs, (inputValues) => ({
  name: `devguard:build_oci_image${inputValues.job_suffix}`,
  job: {
    tags: inputValues.runner_tags,
    stage: inputValues.stage,
    allow_failure: inputValues.allow_failure,
    needs: inputValues.needs,
    dependencies: inputValues.dependencies,
    image: {
      name: "nixos/nix@sha256:0b1530edf840d9af519c7f3970cafbbed68d9d9554a83cc9adc04099753117e1",
      entrypoint: ["/bin/sh", "-c"],
    },
    before_script: [
      `mkdir -p /etc/nix`,
      `cat > /etc/nix/nix.conf << EOF\nsandbox = false\nfilter-syscalls = false\nexperimental-features = nix-command flakes\n$([[ -n "${inputValues.nix_cache_substituter}" ]] && echo "substituters = https://cache.nixos.org ${inputValues.nix_cache_substituter}" || true)\n$([[ -n "${inputValues.nix_cache_public_key}" ]] && echo "trusted-public-keys = cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY= ${inputValues.nix_cache_public_key}" || true)\nEOF`,
      `if [[ -n "$NIX_CACHE_SECRET_KEY" ]]; then\n  echo "$NIX_CACHE_SECRET_KEY" > /tmp/nix-cache-priv-key.pem\nfi`,
      `mkdir -p ~/.aws\necho "[profile nix-cache]" >> ~/.aws/config\necho "s3.addressing_style = path" >> ~/.aws/config`,
    ],
    script: [
      `nix build -L ".#${inputValues.nix_target}" --no-update-lock-file $([[ "${inputValues.nix_impure}" == "true" ]] && echo --impure)`,
      `gzip -cd result > "${inputValues.image}"`,
      `if [[ -n "${inputValues.nix_cache_s3_endpoint}" && -n "$NIX_CACHE_AWS_ACCESS_KEY_ID" ]]; then\n  export AWS_ACCESS_KEY_ID="$NIX_CACHE_AWS_ACCESS_KEY_ID"\n  export AWS_SECRET_ACCESS_KEY="$NIX_CACHE_AWS_SECRET_ACCESS_KEY"\n  nix copy $(nix-store -qR $(readlink result)) --to 's3://${inputValues.nix_cache_s3_bucket}?endpoint=${inputValues.nix_cache_s3_endpoint}&region=${inputValues.nix_cache_region}&scheme=https&profile=nix-cache&secret-key=/tmp/nix-cache-priv-key.pem' || true\nfi`,
      `nix run ${CRANE_FLAKE} -- digest --tarball="${inputValues.image}" > image-digest.txt`,
      // the config digest identifies the built image even when the tarball is not uploaded (push_image) - the manifest
      // provenance compares it against the images the index references
      // checked explicitly: a failing command substitution inside echo does not trip set -e
      `CONFIG=$(tar -xOf "${inputValues.image}" manifest.json | grep -o '"Config": *"[^"]*"' | head -n1 | cut -d'"' -f4)\nif [[ -z "$CONFIG" ]]; then echo "no config found in the manifest of ${inputValues.image}" >&2; exit 1; fi\nCONFIG_SHA=$(tar -xOf "${inputValues.image}" "$CONFIG" | sha256sum | cut -d' ' -f1)\necho "sha256:$CONFIG_SHA" > "${inputValues.image}.config-digest"`,
      // the digest is taken from the push itself - resolving the tag afterwards could return a concurrently pushed image
      `if [[ "${inputValues.push_image}" == "true" ]]; then\n  nix run ${CRANE_FLAKE} -- auth login -u "${inputValues.registry_user}" -p "${inputValues.registry_password}" "${inputValues.registry}"\n  IMAGE_REF=$(echo "${inputValues.image_tag}" | tr '[:upper:]' '[:lower:]')\n  IMAGE_REF="\${IMAGE_REF%@*}"\n  PUSHED_REF=$(nix run ${CRANE_FLAKE} -- push "${inputValues.image}" "$IMAGE_REF")\n  PUSHED_DIGEST="\${PUSHED_REF##*@}"\n  if [[ "$PUSHED_DIGEST" != sha256:* ]]; then echo "crane push returned no digest: $PUSHED_REF" >&2; exit 1; fi\n  echo "$PUSHED_DIGEST" > image-digest.txt\n  echo "IMAGE_TAG=$IMAGE_REF@$PUSHED_DIGEST" > variables.env\n  rm -f "${inputValues.image}"\nelse\n  : > variables.env\nfi`,
    ],
    artifacts: {
      paths: [inputValues.image, `${inputValues.image}.config-digest`, `image-digest.txt`, "variables.env"],
      reports: {
        dotenv: "variables.env",
      },
      when: "on_success",
    },
  },
}));
