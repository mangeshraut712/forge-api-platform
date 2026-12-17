import { describe, expect, it } from "vitest";
import { apiError, ERROR_CODES } from "./errors.js";
import { ALL_SCOPES, hasScope, SCOPES } from "./scopes.js";

describe("hasScope", () => {
  it("requires every listed scope", () => {
    expect(hasScope([SCOPES.TODOS_READ], SCOPES.TODOS_READ)).toBe(true);
    expect(
      hasScope([SCOPES.TODOS_READ], [SCOPES.TODOS_READ, SCOPES.TODOS_WRITE]),
    ).toBe(false);
    expect(hasScope(ALL_SCOPES, [SCOPES.TODOS_READ, SCOPES.TODOS_WRITE])).toBe(
      true,
    );
  });

  it("does not treat a write grant as read, or match by prefix", () => {
    expect(hasScope([SCOPES.TODOS_WRITE], SCOPES.TODOS_READ)).toBe(false);
    expect(hasScope(["todos:*", "todos"], SCOPES.TODOS_READ)).toBe(false);
    expect(hasScope([], SCOPES.TODOS_WRITE)).toBe(false);
  });

  it("is satisfied by an empty requirement list", () => {
    expect(hasScope([], [])).toBe(true);
  });
});

describe("apiError", () => {
  it("builds the minimal envelope", () => {
    expect(apiError(ERROR_CODES.not_found, "Todo not found")).toEqual({
      error: { code: "not_found", message: "Todo not found" },
    });
  });

  it("adds request_id and details only when given", () => {
    expect(
      apiError(ERROR_CODES.validation_error, "Bad input", "req_1", {
        field: "title",
      }),
    ).toEqual({
      error: {
        code: "validation_error",
        message: "Bad input",
        request_id: "req_1",
        details: { field: "title" },
      },
    });
    const noId = apiError(ERROR_CODES.conflict, "Dup", "", null);
    expect(noId.error).not.toHaveProperty("request_id");
    expect(noId.error.details).toBeNull();
  });

  it("uses each error code as its own wire value", () => {
    for (const [key, value] of Object.entries(ERROR_CODES))
      expect(value).toBe(key);
  });
});
