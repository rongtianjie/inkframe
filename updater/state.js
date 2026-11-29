const { open, readFile, rename, unlink } = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

async function syncDirectory(directory) {
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function durableUnlink(file) {
  await unlink(file).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  await syncDirectory(path.dirname(file));
}

async function atomicWrite(file, content) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o644);
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
    await syncDirectory(path.dirname(file));
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

function openState(file) {
  return {
    async read() {
      try {
        return JSON.parse(await readFile(file, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return { scheduledCheckEnabled: false };
      }
    },
    write(state) {
      return atomicWrite(file, JSON.stringify(state) + "\n");
    },
  };
}

module.exports = { atomicWrite, durableUnlink, openState, syncDirectory };
