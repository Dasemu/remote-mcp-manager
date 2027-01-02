# Architecture

## Components

- **`apps/server`** — Express + TypeScript API and proxy. Owns the SQLite DB
  (`apps/server/src/db`), the Docker/Podman control plane (`apps/server/src/docker`), the
  Nixpacks build pipeline (`apps/server/src/build`), secret encryption
  (`apps/server/src/crypto`), and the authenticated reverse proxy to installed MCP
  containers (`apps/server/src/proxy`).
- **`apps/web`** — React + Vite single-page admin panel (install wizard, installation list
  and detail views, login).

## Installation lifecycle

1. Operator submits a repo URL (+ optional git ref) through the web UI.
2. `apps/server/src/service/orchestrator.ts` clones (or updates) the repo, detects env vars
   from its `.env.example`, and creates a draft `Installation` row.
3. On build, the repo is (re-)cloned and built with Nixpacks
   (`apps/server/src/build/nixpacks.ts`) into a Docker image.
4. The image is run as a sibling container attached to its own Docker network, which the manager joins
   (`apps/server/src/docker/containers.ts`), with the resource caps from `CONTAINER_MEMORY_MB`
   / `CONTAINER_CPUS`.
5. Requests to `/mcp/<slug>` are authenticated against the installation's bearer token
   (`apps/server/src/proxy/mcpProxy.ts`, constant-time comparison) and proxied to the
   container's IP on that network.

## Start / Stop / Restart vs Deploy

Two families of actions, both in `apps/server/src/service/orchestrator.ts`:

- **Build / Deploy** change what runs. Build re-clones the repo and produces a new image
  (the running container is untouched). Deploy removes any existing container and creates a
  new one from the built image, so it is the only way to apply changed env/config.
  "Redeploy (env only)" is Deploy again with the current image; "Rebuild & redeploy" is Build
  then Deploy (and stops before deploying if the build fails).
  The branch or tag an installation builds from (`gitRef`) can be changed with
  `PATCH /api/installations/:id/config` (`""` clears it); it applies on the next build.
- **Start / Stop / Restart** only change whether the *existing* container runs
  (`docker stop|start|restart`; nothing is removed or recreated, so they are fast and never
  apply new env/config). Stop sets status `stopped`; the container's `unless-stopped` restart
  policy keeps it stopped until started. Start and Restart set `starting`, wait for the
  container to listen (same health check as Deploy), then `running` (or `error` with the
  reason). If the container no longer exists they fall back to Deploy when the installation
  has a built image, and report an error otherwise.

A build never touches the running container, so an installation that is `running` stays
`running` (and served) during and after a build, even a failed one; the failure shows in the
status detail. The proxy only serves installations in status `running`, so a stopped or restarting
installation answers 404 until it is healthy again. The per-container IP cache is dropped on
every start/stop/restart because the IP can change.

## Why the manager itself must run as a container

Rootless Podman isolates the host network namespace from the container bridge, so the
manager can only reach sibling MCP containers (by IP on `mcp-net`) when it is itself
attached to that network — running it directly on the host only works for routes that
don't need to reach a sibling container (e.g. `/health`, `/api/auth`). See the README's
"Local development (Podman)" section and `LESSONS.md` for the operational detail.

## Self-update

`system/selfUpdate.ts` (state, clone + build in the shared build queue, hand-over) and
`system/selfUpdateHelper.ts` (the updater container's entry point: swap, health check, rollback)
implement the panel's *Update manager* button, exposed as `GET /api/system` and
`POST /api/system/update` behind `requireAuth`. See `docs/operations.md`.
`system/remoteCheck.ts` compares the installed commit (`GIT_SHA`) with the remote head to show how many
commits behind the manager is.

## File transfers (MCP files extension)

MCP servers can receive and return files through the experimental `io.modelcontextprotocol/files` extension. The bytes do not travel over `/mcp`: the server puts a URL in its tool result and the client (Claude) sends or fetches the file there with a plain `PUT`/`GET`, without a bearer token (`credentials: "omit"`).

- Every container gets `MCP_PUBLIC_URL` (`PUBLIC_BASE_URL/mcp/<slug>`, overridable in the installation's env). A server builds its transfer URLs as `$MCP_PUBLIC_URL/files/<id>`.
- `ALL /mcp/:slug/files/:fileId` forwards `GET`, `HEAD` and `PUT` to the container's `/files/<id>`. It skips the bearer check because the URL is the credential: `<id>` must be 32–128 URL-safe characters, and the MCP server has to validate it (random, single use, short lived). Nothing else under `/mcp/:slug/` is forwarded.
- Servers share the panel's origin, so every proxied route drops the request `Cookie` header and the response `Set-Cookie`, and answers with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.
- Claude only transfers files for connectors from its Connectors Directory whose file hosts Anthropic approved; the manager's host must be one of them.
