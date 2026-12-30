import { defineInputsGitLab, defineJobGitLab } from "../lib/JobBuilderGitLab";
import { defineInputsGitHub, defineJobGitHub, githubInputEquals } from "../lib/JobBuilderGitHub";
import { InputGroups, Inputs, Secrets } from "./inputs";
import { ContainerImages } from "../container-image-versions";
import { ACTIONS_CHECKOUT, ACTIONS_DOWNLOAD_ARTIFACT } from "../actions-versions";
import { GitHubReusableSteps } from "../github-resusable-steps";
export const ContainerScanningJobInputs = defineInputsGitLab({
  ...InputGroups.devguardCore,
  devguard_token: Inputs.devguard_token,
  devguard_origin: Inputs.devguard_origin,
  ...InputGroups.devguardScanOutput,

  stage: {
    ...Inputs.stage,
    default: "oci-image" as const,
  },
  job_suffix: Inputs.job_suffix,
  git_strategy: {
    ...Inputs.git_strategy,
    default: "fetch" as const,
  },
  ...InputGroups.jobControl,

  ...InputGroups.ref,

  ...InputGroups.registry,
  registry_password: Inputs.registry_password,

  image_tar_path: Inputs.image_tar_path,
  image_tag: {
    ...Inputs.image_tag,
    default: "" as const,
    description:
      "The (remote) OCI image reference to scan (e.g. ghcr.io/org/image:tag). If provided, this takes precedence over image_tar_path.",
  },

  ...InputGroups.failThresholds,
  ignore_external_references: Inputs.ignore_external_references,
  ignore_upstream_attestations: Inputs.ignore_upstream_attestations,
  extra_args: Inputs.extra_args,

  fetch_image_from_registry: Inputs.fetch_image_from_registry,
});

const ContainerScanningConfig = {
  ...InputGroups.devguardCore,
  ...InputGroups.devguardScanOutput,
  devguard_origin: Inputs.devguard_origin,

  allow_failure: Inputs.allow_failure,

  image_tar_path: Inputs.image_tar_path,
  fetch_image_from_registry: Inputs.fetch_image_from_registry,
  image_suffix: Inputs.image_suffix,

  ...InputGroups.ref,

  ...InputGroups.failThresholds,
  ignore_external_references: Inputs.ignore_external_references,
  ignore_upstream_attestations: Inputs.ignore_upstream_attestations,
  extra_args: Inputs.extra_args,
};

export const ContainerScanningJobInputsGitHub = defineInputsGitHub({
  ...ContainerScanningConfig,
});

export const ContainerScanningTemplateGitHub = defineJobGitHub(ContainerScanningJobInputsGitHub, (inputValues) => ({
  name: "devguard:container-scanning",
  secrets: {
    "devguard-token": Secrets["devguard-token"],
    "submodule-ssh-key": Secrets["submodule-ssh-key"],
  },
  job: {
    "runs-on": "ubuntu-latest",
    steps: [
      GitHubReusableSteps.SetupSubmoduleSsh,
      GitHubReusableSteps.WarnMissingDevGuardToken,
      {
        name: "Checkout code",
        uses: ACTIONS_CHECKOUT,
        with: {
          submodules: "recursive",
          "fetch-depth": 0,
          "persist-credentials": true,
        },
      },
      {
        name: "Download Docker image artifact (created by build-image)",
        uses: ACTIONS_DOWNLOAD_ARTIFACT,
        with: {
          name: `oci-image${inputValues.image_suffix}`,
          path: ".",
        },
        if: githubInputEquals(inputValues.fetch_image_from_registry, "false"),
      },
      {
        name: "Download image-tag artifact (created by build-image)",
        uses: ACTIONS_DOWNLOAD_ARTIFACT,
        with: {
          name: `image-tag${inputValues.image_suffix}`,
          path: ".",
        },
      },
      {
        name: "Download artifact purl (created by build-image)",
        uses: ACTIONS_DOWNLOAD_ARTIFACT,
        with: {
          name: `artifact-purl${inputValues.image_suffix}`,
        },
        if: `$\{{ inputs.devguard-artifact-name == '' }}`,
      },
      {
        name: "Resolve artifact name",
        env: {
          DEVGUARD_ARTIFACT_NAME: `${inputValues.devguard_artifact_name}`,
        } as Record<string, string>,
        run: `if [ -z "$DEVGUARD_ARTIFACT_NAME" ] && [ -f artifact-purl.txt ]; then
  echo "ARTIFACT_NAME=$(cat artifact-purl.txt)" >> $GITHUB_ENV
else
  echo "ARTIFACT_NAME=$DEVGUARD_ARTIFACT_NAME" >> $GITHUB_ENV
fi`,
      },
      {
        name: "Download OCI Image from registry",
        env: {
          GITHUB_TOKEN: "${{ github.token }}",
        },
        run: `IMAGE_TAG=$(cat image-tag.txt)
docker run --rm \\
  --user "$(id -u):$(id -g)" \\
  -e GITHUB_ACTOR -e GITHUB_TOKEN -e IMAGE_TAG \\
  -v "$GITHUB_WORKSPACE:/workspace" \\
  -w /workspace \\
  ${ContainerImages.DEVGUARD_SCANNER} \\
  sh -c 'crane auth login ghcr.io -u "$GITHUB_ACTOR" -p "$GITHUB_TOKEN" && crane pull "$IMAGE_TAG" image.tar'`,
        if: githubInputEquals(inputValues.fetch_image_from_registry, "true"),
      },
      {
        name: "DevGuard Container-Scanning",
        uses: "docker://" + ContainerImages.DEVGUARD_SCANNER,
        "continue-on-error": GitHubReusableSteps.devguardContinueOnError(inputValues.allow_failure),
        with: {
          args: `devguard-scanner container-scanning --origin="${inputValues.devguard_origin}" --assetName="${inputValues.devguard_asset_name}" --apiUrl="${inputValues.devguard_api_url}" --token="\${{ secrets.devguard-token }}" --path="${inputValues.image_tar_path}" --defaultRef="${inputValues.default_ref}" --ref="${inputValues.commit_ref}" --isTag="${inputValues.is_tag}" --artifactName="\${{ env.ARTIFACT_NAME }}" --webUI="${inputValues.devguard_web_ui}" --failOnRisk="${inputValues.fail_on_risk}" --failOnCVSS="${inputValues.fail_on_cvss}" --ignoreExternalReferences=${inputValues.ignore_external_references} --ignoreUpstreamAttestations=${inputValues.ignore_upstream_attestations} -- ${inputValues.extra_args}`,
        },
        env: {
          ARTIFACT_NAME: "${{ env.ARTIFACT_NAME }}",
        } as Record<string, string>,
      },
    ],
  },
}));

export const ContainerScanningTemplate = defineJobGitLab(ContainerScanningJobInputs, (inputValues) => ({
  name: `devguard:container_scanning${inputValues.job_suffix}`,
  job: {
    tags: inputValues.runner_tags,
    stage: inputValues.stage,
    allow_failure: inputValues.allow_failure,
    needs: inputValues.needs,
    dependencies: inputValues.dependencies,
    variables: {
      GIT_STRATEGY: inputValues.git_strategy,
    },
    image: {
      name: ContainerImages.DEVGUARD_SCANNER,
      pull_policy: inputValues.pull_policy,
    },
    script: [
      `echo "Running DevGuard Container Scanning..."`,
      `echo "Image Tag: ${inputValues.image_tag}"`,
      `echo "Image Tar Path: ${inputValues.image_tar_path}"`,
      `echo "Fetch Image From Registry: ${inputValues.fetch_image_from_registry}"`,
      `echo "Origin: ${inputValues.devguard_origin}"`,
      `echo "Asset Name: ${inputValues.devguard_asset_name}"`,
      `echo "API URL: ${inputValues.devguard_api_url}"`,
      `echo "Path: ${inputValues.image_tar_path}"`,
      `echo "Default Ref: ${inputValues.default_ref}"`,
      `echo "Commit Ref: ${inputValues.commit_ref}"`,
      `echo "Is Tag: ${inputValues.is_tag}"`,
      `echo "Artifact Name: ${inputValues.devguard_artifact_name}"`,
      `echo "Web UI: ${inputValues.devguard_web_ui}"`,
      `echo "Fail on Risk: ${inputValues.fail_on_risk}"`,
      `echo "Fail on CVSS: ${inputValues.fail_on_cvss}"`,

      `echo "---"
if [ "${inputValues.fetch_image_from_registry}" = "true" ]; then
    echo "Scanning remote image from registry: $IMAGE_TAG"
    devguard-scanner login -u ${inputValues.registry_user} -p ${inputValues.registry_password} ${inputValues.registry}
    devguard-scanner container-scanning \\
        --origin="${inputValues.devguard_origin}" \\
        --assetName="${inputValues.devguard_asset_name}" \\
        --apiUrl="${inputValues.devguard_api_url}" \\
        --token="${inputValues.devguard_token}" \\
        --image="$IMAGE_TAG" \\
        --defaultRef="${inputValues.default_ref}" \\
        --ref="${inputValues.commit_ref}" \\
        --isTag="${inputValues.is_tag}" \\
        --artifactName="${inputValues.devguard_artifact_name}" \\
        --webUI="${inputValues.devguard_web_ui}" \\
        --failOnRisk="${inputValues.fail_on_risk}" \\
        --failOnCVSS="${inputValues.fail_on_cvss}" \\
        --ignoreExternalReferences=${inputValues.ignore_external_references} \\
        --ignoreUpstreamAttestations=${inputValues.ignore_upstream_attestations} \\
        -- ${inputValues.extra_args}
elif [ -n "${inputValues.image_tag}" ]; then
  echo "Scanning remote image: ${inputValues.image_tag}"
  devguard-scanner login -u ${inputValues.registry_user} -p ${inputValues.registry_password} ${inputValues.registry}
  devguard-scanner container-scanning \\
    --origin="${inputValues.devguard_origin}" \\
    --assetName="${inputValues.devguard_asset_name}" \\
    --apiUrl="${inputValues.devguard_api_url}" \\
    --token="${inputValues.devguard_token}" \\
    --image="${inputValues.image_tag}" \\
    --defaultRef="${inputValues.default_ref}" \\
    --ref="${inputValues.commit_ref}" \\
    --isTag="${inputValues.is_tag}" \\
    --artifactName="${inputValues.devguard_artifact_name}" \\
    --webUI="${inputValues.devguard_web_ui}" \\
    --failOnRisk="${inputValues.fail_on_risk}" \\
    --failOnCVSS="${inputValues.fail_on_cvss}" \\
    --ignoreExternalReferences=${inputValues.ignore_external_references} \\
    --ignoreUpstreamAttestations=${inputValues.ignore_upstream_attestations} \\
    -- ${inputValues.extra_args}
else
  echo "Scanning local tar file: ${inputValues.image_tar_path}"
  devguard-scanner container-scanning \\
    --origin="${inputValues.devguard_origin}" \\
    --assetName="${inputValues.devguard_asset_name}" \\
    --apiUrl="${inputValues.devguard_api_url}" \\
    --token="${inputValues.devguard_token}" \\
    --path="${inputValues.image_tar_path}" \\
    --defaultRef="${inputValues.default_ref}" \\
    --ref="${inputValues.commit_ref}" \\
    --isTag="${inputValues.is_tag}" \\
    --artifactName="${inputValues.devguard_artifact_name}" \\
    --webUI="${inputValues.devguard_web_ui}" \\
    --failOnRisk="${inputValues.fail_on_risk}" \\
    --failOnCVSS="${inputValues.fail_on_cvss}" \\
    -- ${inputValues.extra_args}
fi`,
    ],
  },
}));
