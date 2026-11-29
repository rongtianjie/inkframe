const test = require("node:test");
const assert = require("node:assert/strict");
const { releaseFromTags, findRelease, resolveRegistryTag } = require("../updater/releases");

const digest = "sha256:" + "a".repeat(64);
const updaterDigest = "sha256:" + "b".repeat(64);
const tag = (name, architecture = "amd64") => ({ name, digest, images: [{ os: "linux", architecture }], last_updated: "2026-11-29" });

test("selects the highest numeric stable release and checks its platform", () => {
  const tags = [tag("latest"), tag("v1.99.0-rc.1"), tag("v1.9.0"), tag("v1.10.0"), tag("v1.1.0")];
  assert.equal(releaseFromTags(tags, "v1.2.0", "linux/amd64").version, "v1.10.0");
  assert.equal(releaseFromTags(tags, "v1.10.0", "linux/amd64"), null);
  assert.equal(releaseFromTags(tags, "v1.2.0", "linux/arm64").deployable, false);
});

test("follows Docker Hub pagination and rejects unexpected pagination URLs", async () => {
  const second = "https://hub.docker.com/v2/repositories/johnnyrong/inkframe/tags?page=2";
  const fixture = [{ results: [tag("v1.3.0")], next: second }, { results: [tag("v1.10.0")], next: null }];
  const fetchPage = async () => ({ ok: true, json: async () => fixture.shift() });
  assert.equal((await findRelease({ currentVersion: "v1.0.0", platform: "linux/amd64", fetchPage, resolveTag: async (release) => release })).version, "v1.10.0");
  const unsafe = async () => ({ ok: true, json: async () => ({ results: [], next: "https://example.net/" }) });
  await assert.rejects(findRelease({ currentVersion: "v1.0.0", platform: "linux/amd64", fetchPage: unsafe }));
});

test("resolves the current registry digest and validates the manifest platform", async () => {
  const newerDigest = "sha256:" + "c".repeat(64);
  const responses = [
    { ok: true, json: async () => ({ token: "test" }) },
    { ok: true, headers: new Headers({ "docker-content-digest": newerDigest }),
      json: async () => ({ manifests: [{ platform: { os: "linux", architecture: "arm64" } }] }) },
  ];
  const release = { version: "v1.1.0", digest, deployable: true };
  const result = await resolveRegistryTag(release, "linux/amd64", async () => responses.shift());
  assert.equal(result.digest, newerDigest);
  assert.equal(result.deployable, false);
});

test("requires both app and updater images to be deployable and supports updater alignment", async () => {
  const fetchTags = (items) => async () => ({ ok: true, json: async () => ({ results: items, next: null }) });
  const notReady = await findRelease({
    currentVersion: "v1.0.0",
    updaterVersion: "v1.0.0",
    platform: "linux/amd64",
    fetchPage: fetchTags([tag("v1.1.0")]),
    resolveTag: async (release) => ({ ...release, digest, deployable: true }),
    resolveUpdaterTag: async () => ({ version: "v1.1.0", digest: null, deployable: false }),
  });
  assert.equal(notReady.version, "v1.1.0");
  assert.equal(notReady.appDeployable, true);
  assert.equal(notReady.updaterDeployable, false);
  assert.equal(notReady.deployable, false);

  const alignedCandidate = await findRelease({
    currentVersion: "v1.2.0",
    updaterVersion: "v1.1.0",
    currentAppDigest: digest,
    currentUpdaterDigest: "sha256:" + "d".repeat(64),
    platform: "linux/amd64",
    fetchPage: fetchTags([tag("v1.2.0")]),
    resolveTag: async () => { throw new Error("should not resolve app tag for alignment"); },
    resolveUpdaterTag: async () => ({ version: "v1.2.0", digest: updaterDigest, deployable: true }),
  });
  assert.equal(alignedCandidate.version, "v1.2.0");
  assert.equal(alignedCandidate.appUpdateNeeded, false);
  assert.equal(alignedCandidate.updaterUpdateNeeded, true);
  assert.equal(alignedCandidate.deployable, true);

  const alreadyUpToDate = await findRelease({
    currentVersion: "v1.2.0",
    updaterVersion: "v1.2.0",
    currentAppDigest: digest,
    currentUpdaterDigest: updaterDigest,
    platform: "linux/amd64",
    fetchPage: fetchTags([tag("v1.2.0")]),
    resolveTag: async (release) => release,
    resolveUpdaterTag: async () => ({ version: "v1.2.0", digest: updaterDigest, deployable: true }),
  });
  assert.equal(alreadyUpToDate, null);
});
