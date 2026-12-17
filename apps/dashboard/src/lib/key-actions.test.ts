import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const apiKey = { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() };
  const tx = { apiKey: { create: vi.fn(), update: vi.fn() } };
  return {
    apiKey,
    tx,
    project: { create: vi.fn() },
    transaction: vi.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    assertProjectOwner: vi.fn(),
    requireSessionUser: vi.fn(),
    revalidatePath: vi.fn(),
  };
});

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    randomBytes: (size: number) => Buffer.alloc(size, 0xab),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("@forge/db", () => ({
  prisma: { apiKey: m.apiKey, project: m.project, $transaction: m.transaction },
}));
vi.mock("@forge/auth", () => ({ assertProjectOwner: m.assertProjectOwner }));
vi.mock("./session", () => ({ requireSessionUser: m.requireSessionUser }));

import {
  createApiKeyAction,
  createProjectAction,
  revokeApiKeyAction,
  rotateApiKeyAction,
} from "./key-actions";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-17T12:00:00Z");
// randomBytes is pinned, so the expected hashes are sha256("test-pepper" + key),
// precomputed with the API's scheme (apps/api/src/lib/key-crypto.ts).
const TEST_KEY = "forge_test_" + "ab".repeat(24);
const LIVE_KEY = "forge_live_" + "ab".repeat(24);
const TEST_KEY_HASH =
  "7440621a8c4a96e1f5bfa2cf179d6189f89cf9f71f9af71d26c722dc4c7f91e3";
const LIVE_KEY_HASH =
  "d703600ceda8538dcd54610acc7be6fa788faa8d77fc7511289fb3ecca09bdfc";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("API_KEY_HASH_PEPPER", "test-pepper");
  for (const fn of [
    m.apiKey.create,
    m.apiKey.findFirst,
    m.apiKey.update,
    m.tx.apiKey.create,
    m.tx.apiKey.update,
    m.project.create,
    m.assertProjectOwner,
    m.revalidatePath,
  ]) {
    fn.mockReset();
  }
  m.transaction.mockClear();
  m.requireSessionUser.mockReset().mockResolvedValue({ id: "user_1" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("createApiKeyAction", () => {
  const base = {
    projectId: "p1",
    name: "  CI key ",
    environment: "TEST" as const,
    scopes: ["todos:read" as const, "todos:read" as const],
  };

  it("stores only the peppered hash and visible prefix and returns the raw key once", async () => {
    const result = await createApiKeyAction(base);
    expect(result.success).toBe(true);
    const rawKey = (result as { rawKey: string }).rawKey;
    expect(rawKey).toBe(TEST_KEY);

    const data = m.apiKey.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      projectId: "p1",
      name: "CI key",
      environment: "TEST",
      scopes: ["todos:read"],
    });
    expect(data.keyPrefix).toBe(rawKey.slice(0, 16));
    expect(data.keyHash).toBe(TEST_KEY_HASH);
    expect(JSON.stringify(data)).not.toContain(rawKey);
    expect(data).not.toHaveProperty("expiresAt");
    expect(m.assertProjectOwner).toHaveBeenCalledWith(
      expect.anything(),
      "p1",
      "user_1",
    );
    expect(m.revalidatePath).toHaveBeenCalledWith("/projects/p1/keys");
  });

  it("rejects unknown or empty scopes and blank names without writing", async () => {
    expect(await createApiKeyAction({ ...base, scopes: [] })).toEqual({
      success: false,
      error: "At least one valid scope is required",
    });
    expect(
      await createApiKeyAction({ ...base, scopes: ["admin" as never] }),
    ).toMatchObject({ success: false });
    expect(await createApiKeyAction({ ...base, name: "   " })).toEqual({
      success: false,
      error: "Key name is required",
    });
    expect(m.apiKey.create).not.toHaveBeenCalled();
  });

  it("maps a project the user does not own to a generic not-found", async () => {
    m.assertProjectOwner.mockRejectedValueOnce(
      Object.assign(new Error("nope"), { code: "forbidden" }),
    );
    expect(await createApiKeyAction(base)).toEqual({
      success: false,
      error: "Project not found",
    });
    expect(m.apiKey.create).not.toHaveBeenCalled();
  });

  it("refuses to hash with a short pepper in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("API_KEY_HASH_PEPPER", "short");
    expect(await createApiKeyAction(base)).toEqual({
      success: false,
      error: "Failed to create key",
    });
    expect(m.apiKey.create).not.toHaveBeenCalled();
  });
});

describe("revokeApiKeyAction", () => {
  it("revokes immediately and clears any grace window", async () => {
    m.apiKey.findFirst.mockResolvedValueOnce({
      id: "k1",
      revokedAt: NOW,
      graceEndsAt: new Date(NOW.getTime() + DAY),
    });
    expect(await revokeApiKeyAction({ projectId: "p1", keyId: "k1" })).toEqual({
      success: true,
    });
    expect(m.apiKey.findFirst).toHaveBeenCalledWith({
      where: { id: "k1", projectId: "p1" },
    });
    expect(m.apiKey.update).toHaveBeenCalledWith({
      where: { id: "k1" },
      data: { revokedAt: NOW, graceEndsAt: null },
    });
  });

  it("reports missing and fully revoked keys", async () => {
    m.apiKey.findFirst.mockResolvedValueOnce(null);
    expect(await revokeApiKeyAction({ projectId: "p1", keyId: "k1" })).toEqual({
      success: false,
      error: "Key not found",
    });
    m.apiKey.findFirst.mockResolvedValueOnce({
      id: "k1",
      revokedAt: new Date(NOW.getTime() - DAY),
      graceEndsAt: NOW,
    });
    expect(await revokeApiKeyAction({ projectId: "p1", keyId: "k1" })).toEqual({
      success: false,
      error: "Key is already revoked",
    });
    expect(m.apiKey.update).not.toHaveBeenCalled();
  });
});

describe("rotateApiKeyAction", () => {
  const active = {
    id: "k1",
    name: "CI",
    environment: "LIVE",
    scopes: ["todos:read"],
    revokedAt: null,
    graceEndsAt: null,
    expiresAt: null,
  };

  it("issues a successor and gives the old key a seven-day grace", async () => {
    m.apiKey.findFirst.mockResolvedValueOnce(active);
    const result = await rotateApiKeyAction({ projectId: "p1", keyId: "k1" });
    expect(result.success).toBe(true);
    const rawKey = (result as { rawKey: string }).rawKey;
    expect(rawKey).toBe(LIVE_KEY);
    expect(m.tx.apiKey.update).toHaveBeenCalledWith({
      where: { id: "k1" },
      data: { revokedAt: NOW, graceEndsAt: new Date(NOW.getTime() + 7 * DAY) },
    });
    expect(m.tx.apiKey.create.mock.calls[0]![0].data).toMatchObject({
      name: "CI",
      environment: "LIVE",
      scopes: ["todos:read"],
      rotatedFromId: "k1",
      keyHash: LIVE_KEY_HASH,
    });
  });

  it("does not extend the grace or move revokedAt when rotating again", async () => {
    const revokedAt = new Date(NOW.getTime() - 2 * DAY);
    const graceEndsAt = new Date(NOW.getTime() + 5 * DAY);
    m.apiKey.findFirst.mockResolvedValueOnce({
      ...active,
      revokedAt,
      graceEndsAt,
    });
    await rotateApiKeyAction({ projectId: "p1", keyId: "k1" });
    expect(m.tx.apiKey.update.mock.calls[0]![0].data).toEqual({
      revokedAt,
      graceEndsAt,
    });
  });

  it("refuses expired and fully revoked keys", async () => {
    m.apiKey.findFirst.mockResolvedValueOnce({ ...active, expiresAt: NOW });
    expect(await rotateApiKeyAction({ projectId: "p1", keyId: "k1" })).toEqual({
      success: false,
      error: "Cannot rotate an expired key",
    });
    m.apiKey.findFirst.mockResolvedValueOnce({
      ...active,
      revokedAt: new Date(NOW.getTime() - DAY),
      graceEndsAt: null,
    });
    expect(await rotateApiKeyAction({ projectId: "p1", keyId: "k1" })).toEqual({
      success: false,
      error: "Cannot rotate a revoked key",
    });
    expect(m.transaction).not.toHaveBeenCalled();
  });
});

describe("createProjectAction", () => {
  it("normalises the slug and owns the project as the session user", async () => {
    m.project.create.mockResolvedValueOnce({ id: "p9" });
    expect(
      await createProjectAction({ name: " Todo API ", slug: " Todo API!! " }),
    ).toEqual({ success: true, projectId: "p9" });
    expect(m.project.create).toHaveBeenCalledWith({
      data: {
        name: "Todo API",
        slug: "todo-api",
        ownerId: "user_1",
        plan: "FREE",
      },
    });
  });

  it("maps a duplicate slug and an unauthenticated session", async () => {
    m.project.create.mockRejectedValueOnce(
      Object.assign(new Error("dup"), { code: "P2002" }),
    );
    expect(await createProjectAction({ name: "Todo", slug: "todo" })).toEqual({
      success: false,
      error: "A project with this slug already exists",
    });
    m.requireSessionUser.mockRejectedValueOnce(
      Object.assign(new Error("no session"), { code: "unauthorized" }),
    );
    expect(await createProjectAction({ name: "Todo", slug: "todo" })).toEqual({
      success: false,
      error: "Unauthorized",
    });
  });
});
