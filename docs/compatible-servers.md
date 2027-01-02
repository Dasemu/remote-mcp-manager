# Compatible MCP servers

## What a server must do to run here

- Speak MCP over **Streamable HTTP** at a fixed path (default `/mcp`), listening on the port and
  host the manager injects through env vars (defaults `PORT`, `HOST`; the host is `0.0.0.0`).
  Both names are configurable per installation.
- Build with Nixpacks without a Dockerfile: needs `requirements.txt`/`pyproject.toml` (Python) or
  `package.json` (Node) at the repo root, and a start command (`nixpacks.toml` or `npm start`).
- List its configuration in `.env.example`. The install wizard offers every uncommented `KEY=value`
  line (`readEnvExampleKeys`); comment out anything the manager injects (`HOST`, `PORT`) or that is
  only for standalone runs.
- Do not rely on its own authentication: the manager checks the bearer token before proxying.
- The client's `Authorization` header never reaches the server. If the installation sets
  `MCP_SERVER_TOKEN` or `MCP_AUTH_TOKEN`, the proxy sends that value as the bearer token instead.
- Only `/mcp/<slug>` (and its file transfer URLs) is proxied. Other HTTP routes of the container
  (health pages, update endpoints) are not reachable through the manager, unless the installation
  opts in as below.
- A server whose files third parties must fetch or send without credentials (e.g. Meta downloading a
  video) can expose some path prefixes at `<PUBLIC_BASE_URL>/files/<slug>/...`: set
  `MCP_PUBLIC_FILE_PATHS` (GET, HEAD) and `MCP_PUBLIC_UPLOAD_PATHS` (PUT) to comma-separated first
  segments, and point the server's public base URL setting at that address. Nothing else protects these
  routes, so the server must check signed, expiring URLs on them.

- Do not expect to reach other installations: each one runs on its own network (see
  `docs/operations.md`).

## Servers in this family

| Repo | Stack | Notes |
|---|---|---|
| [email-mcp](https://github.com/Dasemu/email-mcp) | Python | IMAP/SMTP. Needs `IMAP_HOST`, `SMTP_HOST`, `EMAIL_ACCOUNTS`. |
| [nextcloud-mcp](https://github.com/Dasemu/nextcloud-mcp) | Python | Files, calendars, contacts, Talk. |
| [umami-analytics-mcp](https://github.com/Dasemu/umami-analytics-mcp) | Python | Umami analytics. |
| [mcp-hetzner](https://github.com/Dasemu/mcp-hetzner) | Python | Multi-project Hetzner Cloud (`multi_project.py`). |
| [meta-social-mcp](https://github.com/Dasemu/meta-social-mcp) | Node | Facebook Pages and Instagram publishing. For media: `MEDIA_BASE_URL=<base>/files/<slug>`, `MEDIA_SIGNING_SECRET`, `MCP_PUBLIC_FILE_PATHS=media`, `MCP_PUBLIC_UPLOAD_PATHS=upload`. |
| [ig-scraper-mcp](https://github.com/Dasemu/ig-scraper-mcp) | Node | Instagram scraping; needs a persistent `/data` volume. |
| [gemini-media-mcp](https://github.com/Dasemu/gemini-media-mcp) | Node | Image/video generation; installs `ffmpeg`. Signed public-media route needs `MCP_PUBLIC_FILE_PATHS=public-media`. |
| [chatgpt-imagegen-mcp](https://github.com/Dasemu/chatgpt-imagegen-mcp) | Node | Drives chatgpt.com with Playwright; needs a persistent profile and a manual login. For public image URLs: `PUBLIC_BASE_URL=<base>/files/<slug>`, `PUBLIC_MEDIA_SIGNING_SECRET`, `MCP_PUBLIC_FILE_PATHS=public-media`. |

Each repo's README has its own "Deploying with remote-mcp-manager" section with the exact variables.

## Third-party servers

- [playwright-mcp](https://github.com/Dasemu/playwright-mcp) (fork of Microsoft's; remote headless
  browser): see its `docs/remote-mcp-manager.md`.

- [gitea-mcp](https://gitea.com/gitea/gitea-mcp) (official, Go; built by Nixpacks as is): set
  `MCP_MODE=http`, `GITEA_HOST` and `GITEA_ACCESS_TOKEN`.
- [mcp-gsc](https://github.com/AminForou/mcp-gsc) (Google Search Console, Python; installed from
  upstream, no fork). Upstream only offers stdio and SSE, so pin `gitRef` to a reviewed release tag
  and override the start command:

  ```
  python -c "import os, gsc_server as g; s = g.mcp.settings; s.host = '0.0.0.0'; s.port = int(os.environ['PORT']); s.stateless_http = True; s.transport_security.enable_dns_rebinding_protection = False; g.mcp.run(transport='streamable-http')"
  ```

  Set `GSC_SKIP_OAUTH=true` and `GSC_CREDENTIALS` (service account key JSON), and add the service
  account email as a user of each Search Console property. It is read-only unless
  `GSC_ALLOW_WRITE=true` (sitemap submission) or `GSC_ALLOW_DESTRUCTIVE=true` is set.
  To see every property of a Google account without adding a service account to each one, store an
  `authorized_user` JSON (`type`, `client_id`, `client_secret`, `refresh_token`, from a Desktop OAuth
  client whose consent screen is internal or published) on a host volume and point
  `GSC_CREDENTIALS_PATH` at it instead of setting `GSC_CREDENTIALS`.
