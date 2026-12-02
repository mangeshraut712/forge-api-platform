import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  findRepoRoot,
  loadRepoEnv,
} from "../packages/config/load-repo-env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const keys = [
  "FORGE_API_KEY",
  "API_KEY_HASH_PEPPER",
  "AUTH_DEV_LOGIN",
] as const;
const previous = new Map<string, string | undefined>();

function rememberEnv(): void {
  for (const key of keys) previous.set(key, process.env[key]);
}

afterEach(() => {
  for (const key of keys) {
    const value = previous.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  previous.clear();
});

describe("repository env", () => {
  it("finds this checkout from a package directory", () => {
    expect(findRepoRoot(here)).toBe(resolve(here, ".."));
    expect(findRepoRoot(resolve(here, "../apps/todo-demo"))).toBe(
      resolve(here, ".."),
    );
  });

  it("loads the workspace root .env when cwd is a package", () => {
    rememberEnv();
    delete process.env.FORGE_API_KEY;
    delete process.env.API_KEY_HASH_PEPPER;
    delete process.env.AUTH_DEV_LOGIN;

    const root = mkdtempSync(join(tmpdir(), "forge-env-"));
    const pkg = join(root, "apps", "todo-demo");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
    const apiKey = `forge_test_${"ab".repeat(24)}`;
    writeFileSync(
      join(root, ".env"),
      [
        `FORGE_API_KEY=${apiKey}`,
        "API_KEY_HASH_PEPPER=pepper-from-root-32-characters-long",
        "AUTH_DEV_LOGIN=true",
        "",
      ].join("\n"),
    );

    const result = loadRepoEnv(pkg);

    expect(result).toEqual({ path: join(root, ".env"), loaded: true });
    expect(process.env.FORGE_API_KEY).toBe(apiKey);
    expect(process.env.API_KEY_HASH_PEPPER).toBe(
      "pepper-from-root-32-characters-long",
    );
    expect(process.env.AUTH_DEV_LOGIN).toBe("true");
  });

  it("keeps variables that the process already set", () => {
    rememberEnv();
    process.env.API_KEY_HASH_PEPPER = "from-the-process";
    const root = mkdtempSync(join(tmpdir(), "forge-env-"));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []\n");
    writeFileSync(
      join(root, ".env"),
      "API_KEY_HASH_PEPPER=from-the-file-32-characters-long\n",
    );

    loadRepoEnv(root);

    expect(process.env.API_KEY_HASH_PEPPER).toBe("from-the-process");
  });

  it("does not crash when the process has no workspace file", () => {
    rememberEnv();
    delete process.env.AUTH_DEV_LOGIN;
    const dir = mkdtempSync(join(tmpdir(), "forge-no-workspace-"));

    expect(loadRepoEnv(dir)).toEqual({ path: null, loaded: false });
    expect(process.env.AUTH_DEV_LOGIN).toBeUndefined();
  });

  it("leaves the environment alone when the root .env is absent", () => {
    rememberEnv();
    delete process.env.AUTH_DEV_LOGIN;
    const root = mkdtempSync(join(tmpdir(), "forge-env-"));
    mkdirSync(join(root, "apps", "api"), { recursive: true });
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []\n");

    const result = loadRepoEnv(join(root, "apps", "api"));

    expect(result.loaded).toBe(false);
    expect(process.env.AUTH_DEV_LOGIN).toBeUndefined();
  });
});
