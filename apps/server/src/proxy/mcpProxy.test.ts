import { describe, expect, it } from "vitest";
import { forwardsAuthorization, isAuthorized } from "./mcpProxy.js";
import type { Installation } from "../db/installations.js";

function makeInstallation(overrides: Partial<Installation> = {}): Installation {
  return {
    id: "1",
    slug: "test",
    name: "Test",
    repoUrl: "https://example.com/repo.git",
    gitRef: null,
    status: "running",
    statusDetail: null,
    imageTag: "mcpmgr/test:latest",
    containerId: null,
    containerName: "mcp-test",
    internalPort: 8080,
    httpPath: "/mcp",
    portEnvVar: "PORT",
    hostEnvVar: "HOST",
    env: {},
    bearerToken: "secret-token",
    basicAuthUsername: null,
    basicAuthPassword: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("isAuthorized", () => {
  it("accepts a matching bearer token", () => {
    expect(isAuthorized(makeInstallation(), "Bearer secret-token")).toBe(true);
  });

  it("rejects a wrong bearer token", () => {
    expect(isAuthorized(makeInstallation(), "Bearer wrong")).toBe(false);
  });

  it("rejects basic auth when no credentials are configured", () => {
    const creds = Buffer.from("user:pass").toString("base64");
    expect(isAuthorized(makeInstallation(), `Basic ${creds}`)).toBe(false);
  });

  it("accepts matching basic auth when credentials are configured", () => {
    const installation = makeInstallation({ basicAuthUsername: "user", basicAuthPassword: "pass" });
    const creds = Buffer.from("user:pass").toString("base64");
    expect(isAuthorized(installation, `Basic ${creds}`)).toBe(true);
  });

  it("rejects wrong basic auth credentials", () => {
    const installation = makeInstallation({ basicAuthUsername: "user", basicAuthPassword: "pass" });
    const creds = Buffer.from("user:wrong").toString("base64");
    expect(isAuthorized(installation, `Basic ${creds}`)).toBe(false);
  });

  it("rejects when no Authorization header is present", () => {
    expect(isAuthorized(makeInstallation(), "")).toBe(false);
  });
});

describe("file proxy ids", () => {
  it("accepts long url-safe ids and rejects short or odd ones", async () => {
    const { FILE_ID_PATTERN } = await import("./mcpProxy.js");
    expect(FILE_ID_PATTERN.test("a".repeat(43))).toBe(true);
    expect(FILE_ID_PATTERN.test("Ab-_".repeat(10))).toBe(true);
    expect(FILE_ID_PATTERN.test("short")).toBe(false);
    expect(FILE_ID_PATTERN.test("../".repeat(20))).toBe(false);
    expect(FILE_ID_PATTERN.test("a".repeat(129))).toBe(false);
  });
});

describe("forwardsAuthorization", () => {
  it("strips the header for servers without their own auth", () => {
    expect(forwardsAuthorization(makeInstallation({ env: { GITEA_HOST: "https://git.example.com" } }))).toBe(false);
  });

  it("forwards it to servers that check a token themselves", () => {
    expect(forwardsAuthorization(makeInstallation({ env: { MCP_SERVER_TOKEN: "secret-token" } }))).toBe(true);
    expect(forwardsAuthorization(makeInstallation({ env: { MCP_AUTH_TOKEN: "secret-token" } }))).toBe(true);
  });
});
