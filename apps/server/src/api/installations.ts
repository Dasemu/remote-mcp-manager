import { Router } from "express";
import { config } from "../config/env.js";
import {
  type Installation,
  listInstallations,
  getInstallationById,
  deleteInstallation,
  updateInstallation,
} from "../db/installations.js";
import {
  createDraftInstallation,
  configureInstallation,
  buildInstallation,
  deployInstallation,
  redeployInstallation,
  startInstallation,
  stopInstallation,
  restartInstallation,
  removeInstallationContainer,
} from "../service/orchestrator.js";
import { buildLogPath } from "../build/nixpacks.js";
import { generateBearerToken } from "../crypto/secrets.js";
import fs from "node:fs";
import { isSelfUpdateInProgress } from "../system/selfUpdate.js";

export const installationsRouter = Router();

// An update swaps the manager's own container; an installation build or start in flight would be
// killed by it, so changes wait until the update is over.
installationsRouter.use((req, res, next) => {
  if (req.method !== "GET" && isSelfUpdateInProgress()) {
    res.status(409).json({ error: "the manager is updating itself; try again in a minute" });
    return;
  }
  next();
});

// Not masked: this API sits behind single-operator session auth (requireAuth), and the
// operator is the same person who owns these secrets — editing them requires seeing them.
function toPublicJson(installation: Installation) {
  return {
    ...installation,
    publicUrl: `${config.publicBaseUrl}/mcp/${installation.slug}`,
  };
}

installationsRouter.get("/", (_req, res) => {
  res.json(listInstallations().map(toPublicJson));
});

installationsRouter.get("/:id", (req, res) => {
  const installation = getInstallationById(req.params.id);
  if (!installation) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json(toPublicJson(installation));
});

installationsRouter.post("/", async (req, res) => {
  const { name, repoUrl, gitRef } = req.body ?? {};
  if (!name || !repoUrl) {
    res.status(400).json({ error: "name and repoUrl are required" });
    return;
  }
  try {
    const { installation, detectedEnvKeys } = await createDraftInstallation({ name, repoUrl, gitRef });
    res.status(201).json({ installation: toPublicJson(installation), detectedEnvKeys });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

installationsRouter.patch("/:id/config", (req, res) => {
  const {
    env,
    portEnvVar,
    hostEnvVar,
    httpPath,
    internalPort,
    basicAuthUsername,
    basicAuthPassword,
    startCommand,
    publishHostPort,
    hostVolumes,
    gitRef,
  } = req.body ?? {};
  try {
    const installation = configureInstallation(req.params.id, {
      env,
      portEnvVar,
      hostEnvVar,
      httpPath,
      internalPort,
      basicAuthUsername,
      basicAuthPassword,
      startCommand,
      publishHostPort,
      hostVolumes,
      // "" clears the pin: the next build clones the default branch again.
      gitRef: gitRef === "" ? null : gitRef,
    });
    res.json(toPublicJson(installation));
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});

installationsRouter.post("/:id/build", async (req, res) => {
  try {
    const installation = await buildInstallation(req.params.id);
    res.json(toPublicJson(installation));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

installationsRouter.post("/:id/deploy", async (req, res) => {
  try {
    const installation = await deployInstallation(req.params.id);
    res.json(toPublicJson(installation));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

installationsRouter.post("/:id/redeploy", async (req, res) => {
  const rebuild = Boolean(req.body?.rebuild);
  try {
    const installation = await redeployInstallation(req.params.id, { rebuild });
    res.json(toPublicJson(installation));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

for (const [action, handler] of [
  ["start", startInstallation],
  ["stop", stopInstallation],
  ["restart", restartInstallation],
] as const) {
  installationsRouter.post(`/:id/${action}`, async (req, res) => {
    if (!getInstallationById(req.params.id)) {
      res.status(404).json({ error: "not found" });
      return;
    }
    try {
      res.json(toPublicJson(await handler(req.params.id)));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });
}

installationsRouter.get("/:id/logs", (req, res) => {
  const installation = getInstallationById(req.params.id);
  if (!installation) {
    res.status(404).json({ error: "not found" });
    return;
  }

  const dir = `${config.logsDir}/${installation.slug}`;
  if (!fs.existsSync(dir)) {
    res.json({ log: "" });
    return;
  }
  const files = fs.readdirSync(dir).sort();
  const latest = files.at(-1);
  if (!latest) {
    res.json({ log: "" });
    return;
  }
  res.json({ log: fs.readFileSync(buildLogPath(installation.slug, latest.replace(/\.log$/, "")), "utf8") });
});

installationsRouter.delete("/:id", async (req, res) => {
  try {
    await removeInstallationContainer(req.params.id);
    deleteInstallation(req.params.id);
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

installationsRouter.post("/:id/regenerate-token", (req, res) => {
  try {
    const installation = updateInstallation(req.params.id, { bearerToken: generateBearerToken() });
    res.json({ bearerToken: installation.bearerToken });
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});
