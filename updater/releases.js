const repository = "docker.io/johnnyrong/inkframe";
const updaterRepository = "docker.io/johnnyrong/inkframe-updater";
const hubTags = new URL("https://hub.docker.com/v2/repositories/johnnyrong/inkframe/tags/");
const stableVersion = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const imageDigest = /^sha256:[a-f0-9]{64}$/;

function compareVersions(left, right) {
  const lhs = stableVersion.exec(left);
  const rhs = stableVersion.exec(right);
  if (!lhs || !rhs) throw new Error("无法识别正式版本号");
  for (let index = 1; index <= 3; index++) {
    const difference = BigInt(lhs[index]) - BigInt(rhs[index]);
    if (difference !== 0n) return difference > 0n ? 1 : -1;
  }
  return 0;
}

function releaseFromTags(tags, currentVersion, platform) {
  const [os, architecture] = platform.split("/");
  const tag = tags.filter(({ name }) => stableVersion.test(name) && compareVersions(name, currentVersion) > 0)
    .sort((a, b) => compareVersions(b.name, a.name))[0];
  if (!tag) return null;
  const deployable = imageDigest.test(tag.digest) &&
    Boolean(tag.images?.some((image) => image.os === os && image.architecture === architecture));
  return { version: tag.name, digest: tag.digest ?? null, publishedAt: tag.last_updated ?? null, deployable };
}

async function resolveRegistryTag(release, platform, request = fetch, repoPath = "johnnyrong/inkframe") {
  const auth = new URL("https://auth.docker.io/token");
  auth.search = new URLSearchParams({ service: "registry.docker.io", scope: `repository:${repoPath}:pull` });
  const options = { signal: AbortSignal.timeout(15000), redirect: "error" };
  const authResponse = await request(auth, options);
  if (!authResponse.ok) throw new Error("无法获取镜像仓库访问令牌");
  const { token } = await authResponse.json();
  const response = await request(new URL(`/v2/${repoPath}/manifests/${release.version}`, "https://registry-1.docker.io"), {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json",
    },
  });
  if (!response.ok) throw new Error(`镜像仓库查询失败 (HTTP ${response.status})`);
  const digest = response.headers.get("docker-content-digest");
  if (!imageDigest.test(digest)) throw new Error("镜像仓库未提供有效摘要");
  const manifest = await response.json();
  const [os, architecture] = platform.split("/");
  const deployable = Array.isArray(manifest.manifests)
    ? manifest.manifests.some((entry) => entry.platform?.os === os && entry.platform?.architecture === architecture)
    : release.deployable && (!release.digest || release.digest === digest);
  return { ...release, digest, deployable };
}

async function resolveUpdaterCandidate(release, platform, { resolveTag, resolveUpdaterTag }) {
  if (resolveUpdaterTag) return resolveUpdaterTag(release, platform);
  if (resolveTag !== resolveRegistryTag) {
    return { version: release.version, digest: release.digest, deployable: release.deployable };
  }
  try {
    return await resolveRegistryTag(
      { version: release.version, digest: null, deployable: true },
      platform,
      fetch,
      "johnnyrong/inkframe-updater"
    );
  } catch {
    return { version: release.version, digest: null, deployable: false };
  }
}

async function findRelease({
  currentVersion,
  updaterVersion,
  currentAppDigest,
  currentUpdaterDigest,
  platform,
  fetchPage = fetch,
  resolveTag = resolveRegistryTag,
  resolveUpdaterTag,
}) {
  if (!stableVersion.test(currentVersion)) throw new Error("无法识别当前运行版本");
  let url = new URL("?page_size=100", hubTags);
  const visited = new Set();
  const tags = [];
  while (url) {
    if (url.origin !== hubTags.origin || url.pathname.replace(/\/$/, "") !== hubTags.pathname.slice(0, -1) ||
        url.username || url.password || visited.has(url.href) || visited.size >= 100) {
      throw new Error("Docker Hub 分页响应无效");
    }
    visited.add(url.href);
    const response = await fetchPage(url, { signal: AbortSignal.timeout(15000), redirect: "error" });
    if (!response.ok) throw new Error(`Docker Hub 查询失败 (HTTP ${response.status})`);
    const page = await response.json();
    if (!Array.isArray(page.results)) throw new Error("Docker Hub 标签响应无效");
    tags.push(...page.results);
    url = page.next ? new URL(page.next, url) : null;
  }

  let release = releaseFromTags(tags, currentVersion, platform);
  let isAlignment = false;
  if (!release && (updaterVersion !== undefined || currentUpdaterDigest !== undefined)) {
    const updaterBehindVersion = stableVersion.test(updaterVersion) && compareVersions(updaterVersion, currentVersion) < 0;
    const updaterUnknownVersion = !stableVersion.test(updaterVersion);
    if (updaterBehindVersion || (updaterUnknownVersion && currentUpdaterDigest)) {
      const currentTag = tags.find((entry) => entry.name === currentVersion);
      release = {
        version: currentVersion,
        digest: currentAppDigest || currentTag?.digest || null,
        publishedAt: currentTag?.last_updated ?? null,
        deployable: true,
      };
      isAlignment = true;
    }
  }
  if (!release) return null;

  const appResolved = isAlignment && imageDigest.test(currentAppDigest)
    ? { ...release, digest: currentAppDigest, deployable: true }
    : await resolveTag(release, platform);

  const updaterResolved = await resolveUpdaterCandidate(
    { version: release.version, digest: appResolved?.digest ?? null, deployable: Boolean(appResolved?.deployable) },
    platform,
    { resolveTag, resolveUpdaterTag }
  );

  const updaterDigest = imageDigest.test(updaterResolved?.digest) ? updaterResolved.digest : null;
  if (isAlignment) {
    const updaterBehindVersion = stableVersion.test(updaterVersion) && compareVersions(updaterVersion, currentVersion) < 0;
    const alreadyAligned = stableVersion.test(updaterVersion)
      ? compareVersions(updaterVersion, currentVersion) >= 0
      : !updaterDigest || (Boolean(currentUpdaterDigest) && updaterDigest === currentUpdaterDigest);
    if (!updaterBehindVersion && alreadyAligned) return null;
  }

  const appDeployable = Boolean(appResolved?.deployable && imageDigest.test(appResolved?.digest));
  const updaterDeployable = Boolean(updaterResolved?.deployable && updaterDigest);
  const appUpdateNeeded = !isAlignment && compareVersions(release.version, currentVersion) > 0;
  const updaterUpdateNeeded = updaterDigest ? updaterDigest !== currentUpdaterDigest : true;

  return {
    version: release.version,
    digest: appResolved?.digest ?? null,
    updaterDigest,
    publishedAt: appResolved?.publishedAt ?? release.publishedAt ?? null,
    deployable: appDeployable && updaterDeployable,
    appDeployable,
    updaterDeployable,
    appUpdateNeeded,
    updaterUpdateNeeded,
  };
}

function migrationCompatibility(labels, baseline) {
  const minimum = labels["io.inkframe.upgrade.compatible-from"];
  const maximum = labels["io.inkframe.upgrade.compatible-through"];
  if (labels["io.inkframe.upgrade.compatibility"] === "incompatible") return "incompatible";
  if (stableVersion.test(minimum) && stableVersion.test(maximum) &&
      compareVersions(baseline, minimum) >= 0 && compareVersions(baseline, maximum) <= 0) return "compatible";
  return "unknown";
}

module.exports = {
  repository,
  updaterRepository,
  stableVersion,
  imageDigest,
  compareVersions,
  findRelease,
  releaseFromTags,
  resolveRegistryTag,
  migrationCompatibility,
};
