import { describe, expect, it } from "vitest";
import {
  API_KEY_REGEX,
  KEY_PREFIX_BY_ENV,
  KEY_SECRET_BYTES,
  KEY_VISIBLE_PREFIX_LENGTH,
  envFromApiKey,
  isValidApiKeyFormat,
  visibleKeyPrefix,
} from "./keys.js";

const secret = "a".repeat(KEY_SECRET_BYTES * 2);

describe("API key format", () => {
  it("accepts keys built from the env prefix and KEY_SECRET_BYTES of hex", () => {
    for (const prefix of Object.values(KEY_PREFIX_BY_ENV)) {
      const key = prefix + "0123456789abcdef".repeat(KEY_SECRET_BYTES / 8);
      expect(isValidApiKeyFormat(key)).toBe(true);
    }
  });

  it("rejects wrong length, upper-case hex, unknown env and padding", () => {
    expect(isValidApiKeyFormat("forge_test_" + secret.slice(1))).toBe(false);
    expect(isValidApiKeyFormat("forge_test_" + secret + "a")).toBe(false);
    expect(isValidApiKeyFormat("forge_test_" + "A".repeat(48))).toBe(false);
    expect(isValidApiKeyFormat("forge_prod_" + secret)).toBe(false);
    expect(isValidApiKeyFormat(" forge_live_" + secret)).toBe(false);
    expect(isValidApiKeyFormat("forge_live_" + secret + "\n")).toBe(false);
    expect(API_KEY_REGEX.flags).not.toContain("i");
  });
});

describe("envFromApiKey", () => {
  it("maps each prefix to its environment", () => {
    expect(envFromApiKey("forge_test_" + secret)).toBe("TEST");
    expect(envFromApiKey("forge_live_" + secret)).toBe("LIVE");
  });

  it("returns null for anything else", () => {
    expect(envFromApiKey("forge_prod_" + secret)).toBeNull();
    expect(envFromApiKey("FORGE_LIVE_" + secret)).toBeNull();
    expect(envFromApiKey("")).toBeNull();
  });
});

describe("visibleKeyPrefix", () => {
  it("keeps the env prefix plus the first secret characters only", () => {
    const key = "forge_live_0123456789abcdef" + "0".repeat(32);
    const visible = visibleKeyPrefix(key);
    expect(visible).toHaveLength(KEY_VISIBLE_PREFIX_LENGTH);
    expect(visible).toBe("forge_live_01234");
    expect(key.length - visible.length).toBeGreaterThanOrEqual(40);
  });
});
