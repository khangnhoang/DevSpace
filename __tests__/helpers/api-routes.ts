import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

export type EnumeratedRoute = { method: string; path: string; public: boolean };
export type RouteEnumeration = {
  // What the Nest controllers declare, with the public marker (backend/src/auth/routes.ts).
  declared: EnumeratedRoute[];
  // What the Express router actually registered after the application was initialized, as "METHOD path".
  registered: string[];
  // "METHOD path" of every route whose handler or controller carries @Sensitive() (the session guard then skips its
  // cache). Read apart from `declared` so the public-set rows do not change shape.
  sensitive: string[];
};

// Runs inside a child process on the compiled output, because the API relies on decorator metadata that the test
// runner's transform does not emit. The application is built and initialized but never listens, and the pool it
// creates never connects, so nothing is reached. `dist` is the production build and `dist-e2e` the build with the
// test-only routes (AC20).
const SCRIPT = `
const path = require("node:path");
const { ROUTES_ROOT: root, ROUTES_FOLDER: folder } = process.env;
const out = (name) => require(path.join(root, folder, "backend", name));
(async () => {
  const { readServerEnv } = out("src/common/env.js");
  const { createApp } = out("src/bootstrap.js");
  const { listRoutes } = out("src/auth/routes.js");
  const extra = folder === "dist-e2e" ? [out("e2e/e2e.module.js").E2eModule.register()] : [];
  const env = readServerEnv({
    DATABASE_URL: "postgresql://devspace_api:x@127.0.0.1:1/postgres",
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_ANON_KEY: "x",
    ALLOWED_ORIGINS: "http://127.0.0.1:3100",
    ...JSON.parse(process.env.ROUTES_EXTRA_ENV || "{}"),
  });
  const app = await createApp(env, extra);
  await app.init();
  const stack = app.getHttpAdapter().getInstance().router.stack;
  const registered = stack
    .filter((layer) => layer.route)
    .flatMap((layer) => Object.keys(layer.route.methods).map((method) => method.toUpperCase() + " " + layer.route.path));
  const declared = listRoutes(app);
  const { DiscoveryService, Reflector } = require("@nestjs/core");
  const { METHOD_METADATA, PATH_METADATA } = require("@nestjs/common/constants");
  const { RequestMethod } = require("@nestjs/common");
  const { IS_SENSITIVE } = out("src/auth/decorators.js");
  const reflector = app.get(Reflector);
  const sensitive = [];
  for (const { instance, metatype } of app.get(DiscoveryService).getControllers()) {
    if (!instance || !metatype) continue;
    const base = Reflect.getMetadata(PATH_METADATA, metatype) ?? "";
    const prototype = Object.getPrototypeOf(instance);
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = prototype[name];
      if (typeof handler !== "function") continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) continue;
      if (reflector.getAllAndOverride(IS_SENSITIVE, [handler, metatype]) !== true) continue;
      const route = "/" + ["api", base, Reflect.getMetadata(PATH_METADATA, handler) ?? ""]
        .flatMap((part) => part.split("/")).filter((part) => part !== "").join("/");
      sensitive.push(RequestMethod[method] + " " + route);
    }
  }
  await app.close();
  console.log("ROUTES:" + JSON.stringify({ declared, registered, sensitive: sensitive.sort() }));
})().catch((error) => { console.error(error); process.exit(1); });
`;

// Asynchronous on purpose: a synchronous child process blocked the test's event loop for seconds, the API closed its
// idle keep-alive socket meanwhile, and the next fetch reused that dead pooled socket (ECONNRESET).
export async function enumerateRoutes(
  folder: "dist" | "dist-e2e",
  extraEnv: Record<string, string> = {},
): Promise<RouteEnumeration> {
  // The script goes in through stdin: a multi-line argument does not survive Windows command-line quoting.
  const child = spawn(process.execPath, ["-"], {
    cwd: root,
    timeout: 60_000,
    env: {
      ...process.env,
      ROUTES_ROOT: root,
      ROUTES_FOLDER: folder,
      ROUTES_EXTRA_ENV: JSON.stringify(extraEnv),
    },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
    child.stdin.end(SCRIPT);
  });
  const line = stdout.split("\n").find((entry) => entry.startsWith("ROUTES:"));
  if (status !== 0 || !line) {
    throw new Error(
      `Enumerating the routes of ${folder} failed (exit ${status}):\n${stdout}\n${stderr}`,
    );
  }
  return JSON.parse(line.slice("ROUTES:".length)) as RouteEnumeration;
}
