#!/usr/bin/env node
"use strict";

const readline = require("readline");
const { resolveConnection } = require("./lib/config");
const { FieldNotesClient } = require("./lib/client");
const { TOOL_DEFINITIONS, executeOperation } = require("./lib/operations");

function parseCliProfileFlag(argv) {
  const idx = argv.indexOf("--profile");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return null;
}

const profileFlag = parseCliProfileFlag(process.argv.slice(2));
const SERVER_INFO = {
  name: "field-notes-mcp",
  version: "1.0.0",
};

function sendResponse(id, result) {
  const msg = { jsonrpc: "2.0", id, result };
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function sendError(id, code, message, data = undefined) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  const msg = { jsonrpc: "2.0", id: id ?? null, error };
  process.stdout.write(JSON.stringify(msg) + "\n");
}

async function handleRequest(req) {
  const { id, method, params } = req;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  if (method === "initialize") {
    const protocolVersion = params?.protocolVersion || "2024-11-05";
    sendResponse(id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
    });
    return;
  }

  if (method === "ping") {
    sendResponse(id, {});
    return;
  }

  if (method === "tools/list") {
    sendResponse(id, { tools: TOOL_DEFINITIONS });
    return;
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};

    if (!toolName) {
      sendError(id, -32602, "Missing tool name");
      return;
    }

    try {
      const conn = resolveConnection({ profile: profileFlag });
      const client = new FieldNotesClient(conn);
      const output = await executeOperation(client, toolName, args);
      sendResponse(id, {
        content: [
          {
            type: "text",
            text: JSON.stringify(output, null, 2),
          },
        ],
      });
    } catch (err) {
      sendResponse(id, {
        isError: true,
        content: [
          {
            type: "text",
            text: `错误: ${err.message}`,
          },
        ],
      });
    }
    return;
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err.message}`);
    return;
  }
  handleRequest(parsed).catch((err) => {
    process.stderr.write(`[field-notes-mcp] Unhandled error: ${err.stack || err.message}\n`);
    if (parsed && parsed.id !== undefined) {
      sendError(parsed.id, -32603, err.message);
    }
  });
});

process.stdin.on("end", () => {
  process.exit(0);
});
