const fs = require("fs");
const path = require("path");
const db = require("./pool");

async function migrate() {
  const schemaPath = path.join(__dirname, "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  await db.query(sql);
}

module.exports = { migrate };
