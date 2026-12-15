/**
 * Quota enforcement middleware.
 * Increments the Redis counter for the current window and rejects if over limit.
 * Adds X-RateLimit-* headers to the response.
 *
 * The hook is appended after each route's own preHandlers so a scope rejection
 * does not consume the project's quota.
 */
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { checkQuota } from "../services/quota-service.js";
import { sendApiError, quotaExceeded } from "../lib/errors.js";
import { isPublicRoute } from "../lib/request-utils.js";

const enforceQuota: preHandlerHookHandler = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  if (reply.sent || !req.auth || isPublicRoute(req.url)) {
    return;
  }

  const result = await checkQuota(req.auth.project.id, req.auth.project);

  reply.header("X-RateLimit-Limit", result.limit);
  reply.header("X-RateLimit-Remaining", result.remaining);
  reply.header("X-RateLimit-Reset", result.resetUnix);

  if (!result.allowed) {
    return sendApiError(
      reply,
      quotaExceeded(
        `Quota exceeded. Resets at ${new Date(result.resetUnix * 1000).toISOString()}`,
      ),
      req.requestId,
    );
  }
};

export async function quotaPlugin(app: FastifyInstance): Promise<void> {
  app.addHook("onRoute", (routeOptions) => {
    if (isPublicRoute(routeOptions.url)) return;

    const current = routeOptions.preHandler;
    const earlier =
      current == null ? [] : Array.isArray(current) ? current : [current];
    routeOptions.preHandler = [...earlier, enforceQuota];
  });
}
