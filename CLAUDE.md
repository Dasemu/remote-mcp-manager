# CLAUDE.md

## Overview
Self-hosted manager for MCP servers: install one from a GitHub repo URL, build it with
Nixpacks, run it in a container, and expose it at an authenticated `/mcp/<slug>` URL.
npm workspaces monorepo: `apps/server` (Express + TypeScript API) and `apps/web` (React + Vite UI).

## Commands
- Install: `npm install`
- Dev (server): `npm run dev:server`
- Dev (web): `npm run dev --workspace apps/web`
- Test: `npm test` (runs `apps/server`'s vitest suite; `apps/web` has no tests yet)
- Build (server): `npm run build --workspace apps/server`
- Build (web): `npm run build --workspace apps/web`
- Lint: none configured — CI (job `ci`) type-checks via each workspace's build (`tsc`)

## Architecture
Operator installs an MCP server from a repo URL; the server clones it, builds it with
Nixpacks, runs it as a sibling container on a Docker network of its own (joined by the manager), and proxies
authenticated requests to it. See `README.md` for the full flow and `docs/` for details;
`docs/compatible-servers.md` lists the MCP repos it runs and the contract they follow.

## Conventions
- TypeScript, strict mode, ES modules (`type: "module"`) in both workspaces.
- Tests live next to the code as `*.test.ts`, run with vitest.
- Secrets (env vars, bearer tokens) are encrypted at rest with AES-256-GCM (`apps/server/src/crypto/secrets.ts`).

## Workflow quirks
- CI workflows live in `.github/workflows/` (the only workflow directory).
- Local dev requires Podman with a `docker`-compatible socket (see README) because the manager
  itself must run as a container attached to `mcp-net` to reach sibling MCP containers.

## Deployment
- Production: `docker compose up -d --build` behind your own reverse proxy for TLS (see README).
- See `LESSONS.md` before touching the build/container pipeline — several non-obvious gotchas
  (Nixpacks binary extraction, BuildKit/buildx, cgroup delegation) are recorded there.

## Gotchas
- Builds run one at a time; no per-installation resource override (see README "Known limitations").
- The manager enforces its own memory/socket limits (`docs/operations.md`); keep every new long-lived resource bounded.
- Local Node 24 cannot compile `better-sqlite3@11`, so `npm test` fails on the host: run the suite in a
  `node:20` container (`podman run ... docker.io/library/node:20-slim`, repo copied without `node_modules`).
- Self-update (panel button) needs `SELF_UPDATE_REPO_URL` and only works when the manager runs in a
  container; the swap is done by a helper container (`system/selfUpdateHelper.ts`), not by the
  manager itself. Keep the helper standalone (no config/db imports). See `docs/operations.md`.

## Git workflow

```
feat/* ─┐
fix/*  ─┴─► development ──(release PR)──► main
                            hotfix/* ───► main
```

- `main` holds released code; `development` is the integration branch and the default branch.
  Both are protected: no deletion, no force push, no direct commits. Changes land only through
  PRs with green CI.
- New work: branch from `development` as `feat/<topic>` or `fix/<topic>` and open the PR against
  `development`. This also applies to Claude Code worktrees and cloud sessions: never use
  `claude/*` or other prefixes, and never target `main` from a feature branch.
- Urgent production fix: branch from `main` as `hotfix/<topic>` and open the PR against `main`.
  CI merges `main` back into `development` afterwards.
- Release: PR from `development` to `main`, merged with a merge commit (no squash or rebase).
- Head branches are deleted automatically after the merge.
- CI (`.github/workflows/ci.yml`, job `ci`) runs lint, tests and build on every push to every
  branch and on every PR. It must pass before merging.
- Versioning is automatic (`.github/workflows/version.yml`), `X.Y.Z` starting at `1.0.0`:
  a merge into `development` bumps Z; `development` → `main` bumps Y and resets Z; `hotfix/*` →
  `main` bumps Z. Every bump on `main` is tagged `vX.Y.Z`. X is only bumped by hand, in a PR that
  edits the files listed in `.github/version-files`. Never change the version otherwise, and leave
  `version-bot` commits alone.
