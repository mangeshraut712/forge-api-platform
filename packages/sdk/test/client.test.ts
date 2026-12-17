import { describe, expect, it, vi } from "vitest";
import { ForgeApiError, ForgeClient, createForgeClient } from "../src/index.js";

const KEY = "forge_test_" + "0123456789abcdef".repeat(3);

type Call = { url: string; init: RequestInit };

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function client(
  responses: Array<Response | Error>,
  opts: Partial<ConstructorParameters<typeof ForgeClient>[0]> = {},
) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      const next = responses.shift();
      if (!next) throw new Error("no more responses");
      if (next instanceof Error) throw next;
      return next;
    },
  );
  const forge = new ForgeClient({
    apiKey: KEY,
    fetchImpl: fetchImpl as typeof fetch,
    retryBaseDelayMs: 0,
    ...opts,
  });
  return { forge, calls, fetchImpl };
}

describe("ForgeClient options", () => {
  it("rejects missing or malformed keys and bad numeric options", () => {
    expect(() => new ForgeClient({ apiKey: "" })).toThrow("apiKey is required");
    expect(
      () => new ForgeClient({ apiKey: "forge_prod_" + "0".repeat(48) }),
    ).toThrow("valid ForgeAPI key");
    expect(() => new ForgeClient({ apiKey: KEY, timeoutMs: 0 })).toThrow(
      "timeoutMs",
    );
    expect(
      () => new ForgeClient({ apiKey: KEY, timeoutMs: Number.NaN }),
    ).toThrow("timeoutMs");
    expect(() => new ForgeClient({ apiKey: KEY, maxRetries: 6 })).toThrow(
      "maxRetries",
    );
    expect(() => new ForgeClient({ apiKey: KEY, maxRetries: 1.5 })).toThrow(
      "maxRetries",
    );
    expect(createForgeClient({ apiKey: KEY })).toBeInstanceOf(ForgeClient);
  });

  it("strips a trailing slash from the base URL and sends the bearer key", async () => {
    const { forge, calls } = client(
      [json(200, { data: [], nextCursor: null })],
      { baseUrl: "https://api.example.com/" },
    );
    await forge.listTodos();
    expect(calls[0]!.url).toBe("https://api.example.com/v1/todos");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer " + KEY);
    expect(headers["Content-Type"]).toBeUndefined();
    expect(calls[0]!.init.redirect).toBe("error");
  });
});

describe("todo endpoints", () => {
  it("builds list query strings only from provided values", async () => {
    const { forge, calls } = client([
      json(200, { data: [], nextCursor: null }),
      json(200, { data: [], nextCursor: "c2" }),
    ]);
    await forge.listTodos({ limit: 0 });
    const page = await forge.listTodos({ limit: 10, cursor: "c1" });
    expect(calls[0]!.url).toBe("http://localhost:4000/v1/todos?limit=0");
    expect(calls[1]!.url).toBe(
      "http://localhost:4000/v1/todos?limit=10&cursor=c1",
    );
    expect(page.nextCursor).toBe("c2");
  });

  it("encodes ids and sends JSON bodies with the idempotency key", async () => {
    const todo = {
      id: "a/b",
      title: "x",
      completed: false,
      createdAt: "",
      updatedAt: "",
    };
    const { forge, calls } = client([
      json(200, todo),
      json(201, todo),
      json(200, todo),
      json(200, todo),
    ]);
    await forge.getTodo("a/b");
    await forge.createTodo({ title: "x" }, "idem-1");
    await forge.updateTodo("a/b", { completed: true });
    await forge.patchTodo("a/b", { title: "y" }, "idem-2");

    expect(
      calls.map((c) => [
        c.init.method,
        c.url.replace("http://localhost:4000", ""),
      ]),
    ).toEqual([
      ["GET", "/v1/todos/a%2Fb"],
      ["POST", "/v1/todos"],
      ["PUT", "/v1/todos/a%2Fb"],
      ["PATCH", "/v1/todos/a%2Fb"],
    ]);
    const create = calls[1]!.init;
    expect(create.body).toBe(JSON.stringify({ title: "x" }));
    expect(create.headers).toMatchObject({
      "Content-Type": "application/json",
      "Idempotency-Key": "idem-1",
    });
    expect(calls[2]!.init.headers).not.toHaveProperty("Idempotency-Key");
  });

  it("resolves deleteTodo on 204 without reading a body", async () => {
    const { forge, calls } = client([new Response(null, { status: 204 })]);
    await expect(forge.deleteTodo("t1")).resolves.toBeUndefined();
    expect(calls[0]!.init.method).toBe("DELETE");
  });
});

describe("errors", () => {
  it("surfaces the API error body with status, code, request id and details", async () => {
    const { forge } = client([
      json(422, {
        error: {
          code: "validation_error",
          message: "Bad title",
          request_id: "req_1",
          details: { field: "title" },
        },
      }),
    ]);
    const error = await forge
      .createTodo({ title: "" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForgeApiError);
    expect(error).toMatchObject({
      status: 422,
      code: "validation_error",
      message: "Bad title",
      requestId: "req_1",
      details: { field: "title" },
    });
  });

  it("normalises a non-JSON error and falls back to the X-Request-Id header", async () => {
    const { forge } = client([
      new Response("Bad Gateway", {
        status: 502,
        headers: { "X-Request-Id": "hdr_9" },
      }),
    ]);
    const error = await forge
      .createTodo({ title: "x" })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      status: 502,
      code: "internal_error",
      message: "Request failed with status 502",
      requestId: "hdr_9",
    });
  });

  it("uses unknown_error for a 4xx without an error body", async () => {
    const { forge } = client([json(404, { nope: true })]);
    await expect(forge.getTodo("t")).rejects.toMatchObject({
      status: 404,
      code: "unknown_error",
    });
  });
});

describe("retries", () => {
  it("retries GET on 429 and 5xx up to maxRetries, then succeeds", async () => {
    const { forge, fetchImpl } = client([
      json(503, {}),
      json(429, {}),
      json(200, { data: [], nextCursor: null }),
    ]);
    await expect(forge.listTodos()).resolves.toEqual({
      data: [],
      nextCursor: null,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up after maxRetries and throws the last error", async () => {
    const { forge, fetchImpl } = client([json(500, {}), json(500, {})], {
      maxRetries: 1,
    });
    await expect(forge.listTodos()).rejects.toMatchObject({ status: 500 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("retries GET after a network error but never retries writes or 4xx", async () => {
    const network = client([
      new TypeError("fetch failed"),
      json(200, { data: [], nextCursor: null }),
    ]);
    await network.forge.listTodos();
    expect(network.fetchImpl).toHaveBeenCalledTimes(2);

    const write = client([json(503, {}), json(201, {})]);
    await expect(write.forge.createTodo({ title: "x" })).rejects.toMatchObject({
      status: 503,
    });
    expect(write.fetchImpl).toHaveBeenCalledTimes(1);

    const notFound = client([json(404, {}), json(200, {})]);
    await expect(notFound.forge.getTodo("t")).rejects.toMatchObject({
      status: 404,
    });
    expect(notFound.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a GET whose success body is not JSON", async () => {
    const { forge, fetchImpl } = client([
      new Response("<html>", { status: 200 }),
      json(200, { id: "t" }),
    ]);
    await expect(forge.getTodo("t")).resolves.toEqual({ id: "t" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("aborts a request that exceeds timeoutMs", async () => {
    const fetchImpl = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    const forge = new ForgeClient({
      apiKey: KEY,
      fetchImpl: fetchImpl as typeof fetch,
      timeoutMs: 20,
      maxRetries: 0,
    });
    await expect(forge.getTodo("t")).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
