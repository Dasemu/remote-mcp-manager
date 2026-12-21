import crypto from "node:crypto";
import type { Request, Response } from "express";
import httpProxy from "http-proxy";
import { getInstallationBySlug, type Installation } from "../db/installations.js";
import { getContainerIp } from "../docker/containers.js";
import { config } from "../config/env.js";

// proxyTimeout: inactivity timeout on the upstream socket; timeout: same on the client socket.
// Without them a stalled MCP container (or a client that vanished mid-stream) holds its
// sockets and buffers forever, and those pile up until the host runs out of memory.
const proxy = httpProxy.createProxyServer({ proxyTimeout: config.proxyTimeoutMs, timeout: config.proxyTimeoutMs });
let activeProxyRequests = 0;

export function getActiveProxyRequests(): number {
  return activeProxyRequests;
}
proxy.on("error", (err, _req, res) => {
  if (!(res as Response).headersSent) {
    (res as Response).status(502).json({ error: "proxy error", detail: err.message });
  }
});

function stringsMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isAuthorized(installation: Installation, authHeader: string): boolean {
  if (authHeader.startsWith("Bearer ")) {
    const provided = authHeader.slice(7);
    return Boolean(installation.bearerToken) && stringsMatch(installation.bearerToken!, provided);
  }

  // Optional, per-installation: lets a client still using Basic Auth against the old nginx
  // setup keep its credentials instead of switching to a bearer token right away.
  if (authHeader.startsWith("Basic ") && installation.basicAuthUsername && installation.basicAuthPassword) {
    const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
    const separatorIndex = decoded.indexOf(":");
    if (separatorIndex === -1) return false;
    const user = decoded.slice(0, separatorIndex);
    const pass = decoded.slice(separatorIndex + 1);
    return stringsMatch(installation.basicAuthUsername, user) && stringsMatch(installation.basicAuthPassword, pass);
  }

  return false;
}

/** Shared tail of both proxy entry points: bounded concurrency, container lookup, forward. */
async function forward(
  req: Request,
  res: Response,
  installation: Installation,
  upstreamPath: string,
  authorization: string | undefined,
): Promise<void> {
  // Bounded concurrency: when upstreams or Docker stall, shed load rather than queue unboundedly.
  if (activeProxyRequests >= config.maxProxyRequests) {
    res.set("Retry-After", "5").status(503).json({ error: "too many concurrent requests" });
    return;
  }
  activeProxyRequests += 1;
  res.once("close", () => {
    activeProxyRequests -= 1;
  });

  let targetIp: string;
  try {
    targetIp = await getContainerIp(installation.containerName);
  } catch (err) {
    res.status(502).json({ error: "installation unreachable", detail: (err as Error).message });
    return;
  }

  req.url = upstreamPath;
  if (authorization) req.headers.authorization = authorization;
  else delete req.headers.authorization;
  proxy.web(req, res, {
    target: `http://${targetIp}:${installation.internalPort}`,
    changeOrigin: true,
  });
}

// Env vars a server reads to check the Authorization header itself.
const OWN_AUTH_ENV_VARS = ["MCP_SERVER_TOKEN", "MCP_AUTH_TOKEN"];

// The client's credential belongs to the manager and never reaches the server: servers may read
// it as their own upstream token (gitea-mcp does). A server that checks a token itself gets its
// configured one instead, whichever way the client authenticated.
export function backendAuthorization(installation: Installation): string | undefined {
  const token = OWN_AUTH_ENV_VARS.map((name) => installation.env[name]).find(Boolean);
  return token ? `Bearer ${token}` : undefined;
}

export async function handleMcpProxyRequest(req: Request, res: Response): Promise<void> {
  const { slug } = req.params;
  const installation = getInstallationBySlug(slug);
  if (!installation || installation.status !== "running" || !installation.bearerToken) {
    res.status(404).json({ error: "unknown or unavailable installation" });
    return;
  }

  if (!isAuthorized(installation, req.get("authorization") ?? "")) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  await forward(req, res, installation, installation.httpPath, backendAuthorization(installation));
}

// MCP file transfers (extension io.modelcontextprotocol/files): Claude PUTs an upload to, or GETs a
// download from, the URL an MCP server put in its tool result, and sends no bearer token to it
// (`credentials: "omit"`). The URL itself is the credential, so this route skips the bearer check and
// forwards only `/files/<id>` with an unguessable id; the MCP server must validate that id.
export const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const FILE_METHODS = new Set(["GET", "HEAD", "PUT"]);

export async function handleFileProxyRequest(req: Request, res: Response): Promise<void> {
  const { slug, fileId } = req.params;
  if (!FILE_METHODS.has(req.method)) {
    res.set("Allow", "GET, HEAD, PUT").status(405).json({ error: "method not allowed" });
    return;
  }
  if (!FILE_ID_PATTERN.test(fileId)) {
    res.status(404).json({ error: "not found" });
    return;
  }
  const installation = getInstallationBySlug(slug);
  if (!installation || installation.status !== "running") {
    res.status(404).json({ error: "unknown or unavailable installation" });
    return;
  }
  await forward(req, res, installation, `/files/${fileId}`, undefined);
}
