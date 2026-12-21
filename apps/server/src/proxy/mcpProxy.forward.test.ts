import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const installation = {
  slug: "test",
  status: "running",
  containerName: "mcp-test",
  internalPort: 0,
  httpPath: "/mcp",
  env: {} as Record<string, string>,
  bearerToken: "manager-token",
  basicAuthUsername: "user",
  basicAuthPassword: "pass",
};

vi.mock("../db/installations.js", () => ({ getInstallationBySlug: () => installation }));
vi.mock("../docker/containers.js", () => ({ getContainerIp: async () => "127.0.0.1" }));

const { handleFileProxyRequest, handleMcpProxyRequest, handlePublicFileRequest, parsePublicFileUrl } = await import("./mcpProxy.js");

const basic = `Basic ${Buffer.from("user:pass").toString("base64")}`;
let seen: string | undefined;
let seenUrl: string | undefined;
let seenCookie: string | undefined;
const backend = http.createServer((req, res) => {
  seen = req.headers.authorization;
  seenUrl = req.url;
  seenCookie = req.headers.cookie;
  res.end("ok");
});
const app = express();
app.all("/mcp/:slug", handleMcpProxyRequest);
app.all("/mcp/:slug/files/:fileId", handleFileProxyRequest);
app.use("/files", handlePublicFileRequest);
let manager: http.Server;

const listen = (server: http.Server) => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const send = async (path: string, authorization: string) => {
  const { port } = manager.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization } });
  expect(res.status).toBe(200);
};

beforeAll(async () => {
  await listen(backend);
  installation.internalPort = (backend.address() as AddressInfo).port;
  manager = http.createServer(app);
  await listen(manager);
});

afterAll(() => {
  manager.close();
  backend.close();
});

describe("proxied Authorization header", () => {
  it("never passes the client credential to the server", async () => {
    installation.env = {};
    for (const credential of ["Bearer manager-token", basic]) {
      await send("/mcp/test", credential);
      expect(seen).toBeUndefined();
    }
  });

  it("gives a server with its own auth its configured token", async () => {
    installation.env = { MCP_SERVER_TOKEN: "own-token" };
    await send("/mcp/test", basic);
    expect(seen).toBe("Bearer own-token");
  });

  it("sends no credential on the file route", async () => {
    installation.env = { MCP_SERVER_TOKEN: "own-token" };
    await send(`/mcp/test/files/${"a".repeat(43)}`, basic);
    expect(seen).toBeUndefined();
  });
});

describe("public file route", () => {
  const request = async (method: string, path: string) => {
    seenUrl = undefined;
    const { port } = manager.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { cookie: "connect.sid=x" } });
    return res.status;
  };

  it("forwards only the listed prefixes, per method, without cookie or credentials", async () => {
    installation.env = { MCP_PUBLIC_FILE_PATHS: "media", MCP_PUBLIC_UPLOAD_PATHS: "upload", MCP_SERVER_TOKEN: "t" };
    expect(await request("GET", "/files/test/media/a.mp4?exp=1&sig=ab")).toBe(200);
    expect(seenUrl).toBe("/media/a.mp4?exp=1&sig=ab");
    expect(seen).toBeUndefined();
    expect(seenCookie).toBeUndefined();
    expect(await request("PUT", "/files/test/upload/a.mp4?sig=ab")).toBe(200);
    for (const [method, path] of [
      ["GET", "/files/test/upload/a.mp4"],
      ["PUT", "/files/test/media/a.mp4"],
      ["GET", "/files/test/mcp/a"],
      ["GET", "/files/test/media"],
    ]) {
      expect(await request(method, path)).toBe(404);
      expect(seenUrl).toBeUndefined();
    }
    expect(await request("DELETE", "/files/test/media/a.mp4")).toBe(405);
  });

  it("exposes nothing for an installation that did not opt in", async () => {
    installation.env = {};
    expect(await request("GET", "/files/test/media/a.mp4")).toBe(404);
  });

  it("rejects paths that could climb out of a prefix", () => {
    for (const url of ["/test/media/../mcp", "/test/media/%2e%2e/mcp", "/test/media/.env", "/test/media//x", "/test/media/a/"]) {
      expect(parsePublicFileUrl(url)).toBeUndefined();
    }
  });
});
