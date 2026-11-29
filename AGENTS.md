# Repository Guidelines

## Project Structure

- `src/server.js` starts the Express app. Routes live in `src/routes/`, authentication in `src/middleware/`, and PostgreSQL schema, migrations, and seed data in `src/db/`.
- `public/` contains the browser UI. The admin console lives in `public/admin/`, shared browser logic in `public/shared/`, and bundled images in `public/assets/`. Themes are discovered from `public/templates/`.
- `cli/` provides the `field-notes` CLI and `field-notes-mcp` server. `updater/` contains the optional Docker Compose updater. Tests and fixtures live in `test/`.

## Build, Test, and Development

- Use Node.js 22 to match the Docker images. Run `npm ci` to install the locked dependencies.
- Run `cp .env.example .env` for a fresh setup and fill in the database password, admin password, and session secret. `docker compose up -d --build` builds and starts the app and PostgreSQL.
- For a host run, set `DATABASE_URL` to a reachable PostgreSQL instance and `UPLOAD_DIR` to a writable local directory. `npm run dev` restarts on code changes. `npm start` runs the server without watch mode.
- `npm run check` runs the configured JavaScript syntax check. Run `node --test test/*.test.js` for the test suite.

## Coding Style and Naming

Use two-space indentation, double quotes, semicolons, and camelCase for JavaScript names. Keep server and CLI modules in CommonJS and browser scripts compatible with direct loading. Follow `public/templates/AGENTS.md` for theme work. Use lowercase letters, digits, and optional hyphens for theme directory names, such as `dark-journal`. Each theme contains `manifest.json`, `template.js`, and `template.css`.

## Testing Guidelines

Name tests `*.test.js` and use `node:test` with `node:assert/strict`. No coverage threshold is configured. Set `BLOG_TEST_DATABASE_URL` to a disposable PostgreSQL database to enable the integration test. For updater changes, run `bash test/fixtures/updater/compose-test.sh` with Docker available to exercise upgrade and rollback.

## Database Upgrades

For every PostgreSQL schema change, document the supported upgrade paths (see `docs/database-migrations.md`) and include a numbered migration in `src/db/migrations/` that preserves all existing data. Plan the migration order, any data backfill, and recovery if it fails. Verify the migration against a populated database from each supported prior version. Check that existing records and relationships survive, and that rerunning the startup migration is safe.

## Commits and Pull Requests

Automatically commit code changes grouped by feature or logical change once each self-contained unit of work is complete and verified; avoid bundling unrelated edits into a single commit and stage only the files belonging to that change. Use short, imperative subjects, and include a concise commit message body summarizing what changed (for example, brief bullet points or a short paragraph outlining the key changes and purpose). History includes plain subjects and scoped Conventional Commits, such as `feat(admin): add editor scroll sync`. In pull requests, summarize the change, report verification, link related issues when available, and include screenshots for visible UI changes. Keep `.env` and credentials out of commits.

## Versioning and Releases

Follow Semantic Versioning (`MAJOR.MINOR.PATCH`) with no leading zeros:
- Increment `MAJOR` for breaking changes or incompatible upgrade paths.
- Increment `MINOR` for backward-compatible new features or enhancements.
- Increment `PATCH` for backward-compatible bug fixes, security fixes, and minor maintenance.

Keep version formats consistent across artifacts: use `X.Y.Z` in `package.json` (for example, `1.2.0`) and `vX.Y.Z` for Git release tags and Docker release tags (matching `^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`, as required by `updater/releases.js` and `.github/workflows/docker-publish.yml`). Avoid pre-release suffixes on stable release tags, and update `package.json` to match before creating a `vX.Y.Z` tag.
