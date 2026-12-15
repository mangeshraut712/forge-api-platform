/**
 * ForgeAPI server — Fastify entry point.
 * Wires CORS, request-id, auth, quota, logging, error handling, and routes.
 */
import "@forge/config/register-repo-env";
import Fastify from "fastify";
import { pathToFileURL } from "node:url";
import { env } from "./lib/env.js";
import { closeRedis } from "./lib/redis.js";
import { corsPlugin } from "./plugins/cors.js";
import { requestIdPlugin } from "./middleware/request-id.js";
import { authPlugin } from "./middleware/auth.js";
import { quotaPlugin } from "./middleware/quota.js";
import { requestLoggerPlugin } from "./middleware/request-logger.js";
import { errorHandlerPlugin } from "./middleware/error-handler.js";
import { healthRoutes } from "./routes/health.js";
import { todoRoutes } from "./routes/v1/todos.js";

async function buildServer() {
  const app = Fastify({
    bodyLimit: 1_048_576,
    logger: {
      level: env.isProd ? "info" : "debug",
      transport: env.isProd
        ? undefined
        : { target: "pino-pretty", options: { colorize: true } },
    },
    // Numeric hop counts are accepted by proxy-addr at runtime. Fastify's
    // published option type only lists boolean and address strings.
    trustProxy: env.trustProxy as boolean | string,
  });

  // Plugins (order matters)
  // Call the local plugins directly so their hooks are attached to the root
  // instance. Registering them as sibling plugins would encapsulate the hooks
  // before the routes are registered below.
  await corsPlugin(app);
  await requestIdPlugin(app);
  await authPlugin(app);
  await requestLoggerPlugin(app);
  await quotaPlugin(app);
  await errorHandlerPlugin(app);

  // Routes
  await healthRoutes(app);
  await todoRoutes(app);

  return app;
}

async function start() {
  const app = await buildServer();

  try {
    await app.listen({ port: env.port, host: env.host });
    console.log(`\n🚀 ForgeAPI running at http://${env.host}:${env.port}\n`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received, shutting down...`);
    await app.close();
    await closeRedis();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(process.argv[1]).href
  : false;

if (isMainModule) {
  start().catch((err) => {
    console.error("Fatal error during startup:", err);
    process.exit(1);
  });
}

export { buildServer };
