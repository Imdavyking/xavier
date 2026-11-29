import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { FIAT_BY_COUNTRY } from "../lib/region.js";
import { toMinor, usdRate } from "../services/fx.js";
import { hasLiquidity } from "../services/liquidity.js";

const querySchema = z.object({
  amount: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .refine((v) => Number(v) > 0),
  currency: z.literal("usdg"),
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
});

export const quote = new Hono();

// Public, read-only price preview for the SDK pay button. Uses the same rate + rounding as /checkout,
// so the button price matches the confirmation sheet unless the (60s-cached) FX rate moves in between.
quote.get("/", zValidator("query", querySchema), async (c) => {
  const { amount, country } = c.req.valid("query");
  const region = FIAT_BY_COUNTRY[country];
  if (!region) return c.json({ error: { code: "unsupported_region" } }, 422);

  // Don't advertise a price we couldn't settle; the SDK disables the button on this.
  if (!(await hasLiquidity(amount)))
    return c.json({ error: { code: "insufficient_liquidity" } }, 503);

  let rate: number;
  try {
    rate = await usdRate(region.currency);
  } catch (err) {
    console.error("[quote] fx unavailable", err);
    return c.json({ error: { code: "fx_unavailable" } }, 503);
  }

  c.header("Cache-Control", "public, max-age=30");
  return c.json({
    fiat: { currency: region.currency, amountMinor: toMinor(amount, rate) },
  });
});
