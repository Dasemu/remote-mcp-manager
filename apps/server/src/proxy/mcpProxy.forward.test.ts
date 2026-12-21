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

const { handleFileProxyRequest, handleMcpProxyRequest } = await import("./mcpProxy.js");

const basic = `Basic ${Buffer.from("user:pass").toString("base64")}`;
let seen: string | undefined;
const backend = http.createServer((req, res) => {
  seen = req.headers.authorization;
  res.end("ok");
});
const app = express();
app.all("/mcp/:slug", handleMcpProxyRequest);
app.all("/mcp/:slug/files/:fileId", handleFileProxyRequest);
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
