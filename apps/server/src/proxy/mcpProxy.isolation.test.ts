import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const installation = vi.hoisted(() => ({
  slug: "test",
  status: "running",
  containerName: "mcp-test",
  internalPort: 0,
  httpPath: "/mcp",
  env: { MCP_PUBLIC_FILE_PATHS: "media" },
  bearerToken: "secret-token",
}));

vi.mock("../db/installations.js", () => ({ getInstallationBySlug: () => installation }));
vi.mock("../docker/containers.js", () => ({ getContainerIp: async () => "127.0.0.1" }));

const { handleFileProxyRequest, handleMcpProxyRequest, handlePublicFileRequest } = await import("./mcpProxy.js");

const seenCookies: (string | undefined)[] = [];
const upstream = http.createServer((req, res) => {
  seenCookies.push(req.headers.cookie);
  res.writeHead(200, {
    "content-type": "text/html",
    "set-cookie": "connect.sid=planted",
    "content-security-policy": "default-src *",
  });
  res.end("<script></script>");
});

const app = express();
app.all("/mcp/:slug", handleMcpProxyRequest);
app.all("/mcp/:slug/files/:fileId", handleFileProxyRequest);
app.use("/files", handlePublicFileRequest);
let manager: http.Server;
let base: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  installation.internalPort = (upstream.address() as AddressInfo).port;
  await new Promise<void>((resolve) => {
    manager = app.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(manager.address() as AddressInfo).port}`;
});

afterAll(() => {
  manager.close();
  upstream.close();
});

describe("proxied servers are kept apart from the panel", () => {
  it.each(["/mcp/test", `/mcp/test/files/${"a".repeat(43)}`, "/files/test/media/file.png"])("%s", async (path) => {
    const response = await fetch(`${base}${path}`, {
      headers: { authorization: "Bearer secret-token", cookie: "connect.sid=panel" },
    });

    expect(response.status).toBe(200);
    expect(seenCookies.at(-1)).toBeUndefined();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("content-security-policy")).toBe("sandbox");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
