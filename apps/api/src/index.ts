import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { env } from "./lib/env.js";
import { dashboard } from "./routes/dashboard.js";
import { payments } from "./routes/payments.js";
import { webhooks } from "./routes/webhooks.js";
import { startSettlementWorker } from "./services/settlement.js";

const app = new Hono();
app.use("/v1/*", cors({ origin: "*", allowHeaders: ["content-type", "x-xavier-key"] }));
app.get("/health", (c) => c.json({ ok: true }));
app.route("/v1/payments", payments);
app.route("/webhooks", webhooks);
app.route("/api/dashboard", dashboard); // same-origin only: no CORS, cookie session + CSRF header

// Serve the built merchant site (apps/web) from the same origin so the session cookie just works.
const webDist = resolve(process.cwd(), "../web/dist");
if (existsSync(webDist)) {
  const rel = relative(process.cwd(), webDist);
  app.use("/*", serveStatic({ root: rel }));
  app.get("*", serveStatic({ path: `${rel}/index.html` })); // SPA fallback
}

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: { code: "internal_error" } }, 500);
});

startSettlementWorker();
serve({ fetch: app.fetch, port: env.PORT }, (i) => console.log(`xavier api :${i.port}`));
