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
- The `Authorization` header is stripped before proxying, so the manager's token never reaches the
  server. It is forwarded only when the installation sets `MCP_SERVER_TOKEN` or `MCP_AUTH_TOKEN`
  (set it to the installation's bearer token).
- Only `/mcp/<slug>` is proxied. Other HTTP routes of the container (health pages, media downloads,
  update endpoints) are not reachable through the manager.

## Servers in this family

| Repo | Stack | Notes |
|---|---|---|
| [email-mcp](https://github.com/Dasemu/email-mcp) | Python | IMAP/SMTP. Needs `IMAP_HOST`, `SMTP_HOST`, `EMAIL_ACCOUNTS`. |
| [nextcloud-mcp](https://github.com/Dasemu/nextcloud-mcp) | Python | Files, calendars, contacts, Talk. |
| [umami-analytics-mcp](https://github.com/Dasemu/umami-analytics-mcp) | Python | Umami analytics. |
| [mcp-hetzner](https://github.com/Dasemu/mcp-hetzner) | Python | Multi-project Hetzner Cloud (`multi_project.py`). |
| [seo-mcp](https://github.com/Dasemu/seo-mcp) | Node | Search Console, Indexing API, Bing. |
| [meta-social-mcp](https://github.com/Dasemu/meta-social-mcp) | Node | Facebook Pages and Instagram publishing. |
| [ig-scraper-mcp](https://github.com/Dasemu/ig-scraper-mcp) | Node | Instagram scraping; needs a persistent `/data` volume. |
| [gemini-media-mcp](https://github.com/Dasemu/gemini-media-mcp) | Node | Image/video generation; installs `ffmpeg`. Signed public-media route is not proxied. |
| [chatgpt-imagegen-mcp](https://github.com/Dasemu/chatgpt-imagegen-mcp) | Node | Drives chatgpt.com with Playwright; needs a persistent profile and a manual login. |

Each repo's README has its own "Deploying with remote-mcp-manager" section with the exact variables.

## Third-party servers

- [gitea-mcp](https://gitea.com/gitea/gitea-mcp) (official, Go; built by Nixpacks as is): set
  `MCP_MODE=http`, `GITEA_HOST` and `GITEA_ACCESS_TOKEN`.
