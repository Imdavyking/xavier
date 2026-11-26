import type { Merchant } from "@prisma/client";
import { createMiddleware } from "hono/factory";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import { SignJWT, jwtVerify } from "jose";
import { db } from "./db.js";
import { env } from "./env.js";

const COOKIE = "xv_session";
const MAX_AGE = 60 * 60 * 24 * 7;
const secret = new TextEncoder().encode(env.SESSION_SECRET);

export type SessionEnv = { Variables: { merchant: Merchant } };

export async function startSession(c: Context, merchantId: string) {
  const token = await new SignJWT({}).setProtectedHeader({ alg: "HS256" })
    .setSubject(merchantId).setIssuedAt().setExpirationTime(`${MAX_AGE}s`).sign(secret);
  setCookie(c, COOKIE, token, {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: MAX_AGE, secure: env.PUBLIC_URL.startsWith("https"),
  });
}

export const endSession = (c: Context) => deleteCookie(c, COOKIE, { path: "/" });

export const requireSession = createMiddleware<SessionEnv>(async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: { code: "unauthenticated" } }, 401);
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    const merchant = payload.sub ? await db.merchant.findUnique({ where: { id: payload.sub } }) : null;
    if (!merchant) throw new Error("no merchant");
    c.set("merchant", merchant);
  } catch {
    endSession(c);
    return c.json({ error: { code: "unauthenticated" } }, 401);
  }
  await next();
});

/** Cookie auth needs CSRF protection. Cross-site pages can't set a custom header without a CORS preflight, which we never allow. */
export const requireCsrfHeader = createMiddleware(async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && c.req.header("x-xavier-csrf") !== "1") {
    return c.json({ error: { code: "csrf" } }, 403);
  }
  await next();
});
