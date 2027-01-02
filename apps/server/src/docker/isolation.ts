import os from "node:os";
import Docker from "dockerode";
import { config } from "../config/env.js";
import type { Installation } from "../db/installations.js";
import { withTimeout } from "../util/withTimeout.js";

const docker = new Docker({ socketPath: config.dockerSocketPath });
const DOCKER_CALL_TIMEOUT_MS = 10_000;

// Every installation runs on a network of its own, so that it cannot talk to the other MCP
// containers (they have no authentication) or to the manager. Set to "false" on an installation
// to keep it on the shared network, e.g. one that another container must reach by name.
export const ISOLATED_NETWORK_VAR = "MCP_ISOLATED_NETWORK";

const PREFIX = `${config.mcpNetworkName}-isolated-`;

// The manager joins each isolated network to proxy into it, so its own addresses there are
// reachable from the isolated container. Connections arriving on them are dropped.
const managerAddresses = new Set<string>();

export function isIsolated(installation: Installation): boolean {
  return installation.env[ISOLATED_NETWORK_VAR] !== "false";
}

export function networkFor(installation: Installation): string {
  return isIsolated(installation) ? `${PREFIX}${installation.slug}` : config.mcpNetworkName;
}

export function isIsolatedNetwork(name: string): boolean {
  return name.startsWith(PREFIX);
}

/** Whether a connection to this local address of the manager comes from an isolated container. */
export function isFromIsolatedNetwork(localAddress: string | undefined): boolean {
  if (!localAddress) return false;
  const address = localAddress.replace(/^::ffff:/, "");
  // Link-local IPv6 would sidestep the list above; no legitimate client uses it.
  return address.startsWith("fe80:") || managerAddresses.has(address);
}

function inspectSelf() {
  return withTimeout(docker.getContainer(os.hostname()).inspect(), DOCKER_CALL_TIMEOUT_MS, "docker inspect self");
}

/** Connects the manager to an isolated network (idempotent). No-op when it isn't a container. */
export async function attachManager(network: string): Promise<void> {
  let self;
  try {
    self = await inspectSelf();
  } catch {
    return; // running outside a container (local dev): it reaches containers without joining
  }
  if (!self.NetworkSettings.Networks[network]) {
    try {
      await withTimeout(
        docker.getNetwork(network).connect({ Container: self.Id }),
        DOCKER_CALL_TIMEOUT_MS,
        `docker network connect ${network}`,
      );
    } catch (err) {
      // A concurrent caller may have connected it first.
      if (!/already exists/i.test((err as Error).message)) throw err;
    }
    self = await inspectSelf();
  }
  const address = self.NetworkSettings.Networks[network]?.IPAddress;
  if (address) managerAddresses.add(address);
}

/** Best-effort cleanup of a deleted installation's network. */
export async function removeIsolatedNetwork(installation: Installation): Promise<void> {
  if (!isIsolated(installation)) return;
  const network = docker.getNetwork(networkFor(installation));
  try {
    await withTimeout(network.disconnect({ Container: os.hostname(), Force: true }), DOCKER_CALL_TIMEOUT_MS, "docker network disconnect");
  } catch {
    // not connected
  }
  try {
    await withTimeout(network.remove(), DOCKER_CALL_TIMEOUT_MS, "docker network rm");
  } catch {
    // already gone or still in use
  }
}
