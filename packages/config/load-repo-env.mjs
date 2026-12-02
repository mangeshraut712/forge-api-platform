import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

/**
 * Walk up to the pnpm workspace that contains this checkout.
 * Package scripts run with the package as cwd, so a root `.env` is not picked
 * up by `dotenv/config` unless the search starts from the workspace root.
 */
export function findRepoRoot(startDir) {
  let dir = resolve(startDir);
  while (true) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not find the workspace root from ${startDir}`);
    }
    dir = parent;
  }
}

export function loadRepoEnv(
  startDir = dirname(fileURLToPath(import.meta.url)),
) {
  // A deployed image may only have process env and no workspace file.
  // Missing .env is optional; missing the checkout marker must be too.
  let root;
  try {
    root = findRepoRoot(startDir);
  } catch {
    return { path: null, loaded: false };
  }
  const path = resolve(root, ".env");
  if (!existsSync(path)) return { path, loaded: false };
  const result = config({ path, override: false });
  return { path, loaded: result.parsed != null };
}
