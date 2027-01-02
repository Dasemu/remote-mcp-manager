import { describe, expect, it, vi } from "vitest";
import type { Installation } from "../db/installations.js";

vi.mock("../config/env.js", () => ({
  config: { dockerSocketPath: "/nonexistent", mcpNetworkName: "mcp-net" },
}));

const { isFromIsolatedNetwork, isIsolatedNetwork, networkFor } = await import("./isolation.js");

const installation = (env: Record<string, string>) => ({ slug: "playwright", env }) as unknown as Installation;

describe("network isolation", () => {
  it("keeps installations on the shared network unless they opt out", () => {
    expect(networkFor(installation({}))).toBe("mcp-net");
    expect(isIsolatedNetwork("mcp-net")).toBe(false);
  });

  it("gives an opted-in installation its own network", () => {
    const network = networkFor(installation({ MCP_ISOLATED_NETWORK: "true" }));
    expect(network).toBe("mcp-net-isolated-playwright");
    expect(isIsolatedNetwork(network)).toBe(true);
  });

  it("rejects link-local connections and accepts loopback", () => {
    expect(isFromIsolatedNetwork("fe80::1")).toBe(true);
    expect(isFromIsolatedNetwork("::ffff:127.0.0.1")).toBe(false);
  });
});
