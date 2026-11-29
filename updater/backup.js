const { createHash } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { mkdir, readdir, rename, rm, stat, readFile, lstat, open } = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pipeline } = require("node:stream/promises");
const { atomicWrite, syncDirectory } = require("./state");

const snapshots = ["db.dump", "uploads.tar.gz"];
const jobIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

async function fingerprint(file) {
  const info = await stat(file);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { bytes: info.size, sha256: hash.digest("hex") };
}

async function command(child, { input, output, name }) {
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`${name} 失败`)));
  });
  const consumeInput = input ? pipeline(createReadStream(input), child.stdin) : child.stdin.end();
  const consumeOutput = output ? pipeline(child.stdout, createWriteStream(output, { mode: 0o600 })) : child.stdout.resume();
  await Promise.allSettled([exit, input && consumeInput, output && consumeOutput]).then((results) => {
    if (results.some((result) => result.status === "rejected")) throw new Error(`${name} 失败`);
  });
}

async function validateUploadTree(directory) {
  for (const name of await readdir(directory)) {
    const file = path.join(directory, name);
    const info = await lstat(file);
    if (info.isDirectory()) await validateUploadTree(file);
    else if (!info.isFile() || info.nlink !== 1) throw new Error("上传卷包含不支持的文件类型");
  }
}

async function syncAndFingerprint(file) {
  const handle = await open(file, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
  return fingerprint(file);
}

function createBackupStore({ directory, uploads, database, user, docker }) {
  if (!database || !user || /^(postgres|template[01])$/i.test(database)) throw new Error("应用数据库配置无效");
  function folder(jobId) {
    if (!jobIdPattern.test(jobId)) throw new Error("备份任务 ID 无效");
    return path.join(directory, jobId);
  }
  const postgres = (id, executable, args, options = {}) =>
    command(docker.postgresCommand(id, executable, args), { name: executable, ...options });
  const tar = (args) => command(spawn("tar", args, { stdio: ["pipe", "pipe", "ignore"] }), { name: "上传归档" });

  async function verifyBackup(manifest) {
    for (const name of snapshots) {
      const fingerprintOnDisk = await fingerprint(path.join(folder(manifest.jobId), name));
      const expected = manifest.files[name];
      if (!expected || fingerprintOnDisk.bytes !== expected.bytes || fingerprintOnDisk.sha256 !== expected.sha256) {
        throw new Error("备份完整性校验失败");
      }
    }
  }

  return {
    verifyBackup,
    async createBackup({ jobId, deployment }) {
      const destination = folder(jobId);
      const temporary = destination + ".partial";
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await rm(temporary, { recursive: true, force: true });
      await mkdir(temporary, { mode: 0o700 });
      try {
        const dump = path.join(temporary, "db.dump");
        const archive = path.join(temporary, "uploads.tar.gz");
        await postgres(deployment.postgresId, "pg_dump", ["-Fc", "--username", user, "--dbname", database], { output: dump });
        await postgres(deployment.postgresId, "pg_restore", ["--exit-on-error", "--file=/dev/null"], { input: dump });
        await validateUploadTree(uploads);
        await tar(["-czf", archive, "-C", uploads, "."]);
        await tar(["-tzf", archive]);
        const files = Object.fromEntries(await Promise.all(snapshots.map(async (name) => [name, await syncAndFingerprint(path.join(temporary, name))])));
        const manifest = { jobId, deployment, database, user, files, createdAt: new Date().toISOString() };
        await atomicWrite(path.join(temporary, "manifest.json"), JSON.stringify(manifest));
        await rename(temporary, destination);
        await syncDirectory(directory);
        await verifyBackup(manifest);
        return manifest;
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    },
    async restoreBackup(manifest) {
      await verifyBackup(manifest);
      const snapshot = folder(manifest.jobId);
      const saved = JSON.parse(await readFile(path.join(snapshot, "manifest.json"), "utf8"));
      if (saved.database !== database || saved.user !== user || saved.deployment.postgresId !== manifest.deployment.postgresId ||
          saved.deployment.uploadsVolume !== manifest.deployment.uploadsVolume) throw new Error("备份与部署不匹配");
      const id = saved.deployment.postgresId;
      await postgres(id, "pg_restore", ["--exit-on-error", "--clean", "--if-exists", "--create", "--username", user, "--dbname", "postgres"],
        { input: path.join(snapshot, "db.dump") });
      for (const name of await readdir(uploads)) await rm(path.join(uploads, name), { recursive: true, force: true });
      await tar(["-xzpf", path.join(snapshot, "uploads.tar.gz"), "-C", uploads]);
    },
  };
}

module.exports = { createBackupStore };
