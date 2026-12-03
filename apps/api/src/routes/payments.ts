import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { requireKey, type AuthEnv } from "../lib/auth.js";
import { db } from "../lib/db.js";
import { env } from "../lib/env.js";
import { FIAT_BY_COUNTRY } from "../lib/region.js";
import { toMinor, usdRate } from "../services/fx.js";
import { hasLiquidity } from "../services/liquidity.js";
import { initializeTransaction } from "../services/paystack.js";
import {
  isValidOwnerSignature,
  prepareSponsoredOp,
  sponsoredEnabled,
} from "../services/sponsored.js";
import { upsertPaymentIntent } from "../services/stripe.js";

const createSchema = z.object({
  currency: z.literal("usdg"),
  amount: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .refine((v) => Number(v) > 0),
  reference: z.string().max(128).optional(),
  metadata: z.record(z.string()).optional(),
});

const authorizeSchema = z.object({
  signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
});

const checkoutSchema = z.object({
  /** The Web3Auth owner EOA. The payer's on-chain identity is the smart account derived from it. */
  payerAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  email: z.string().email(),
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
});

export const payments = new Hono<AuthEnv>();

// Merchant-authenticated: create a payment. Secret key = server-side (recommended);
// publishable key only if the merchant opted into client-set amounts.
payments.post("/", requireKey, zValidator("json", createSchema), async (c) => {
  const merchant = c.get("merchant");
  if (c.get("keyType") === "pk" && !merchant.allowClientAmounts) {
    return c.json({ error: { code: "client_amounts_disabled" } }, 403);
  }
  if (!merchant.payoutAddress)
    return c.json({ error: { code: "payout_address_required" } }, 403);
  const body = c.req.valid("json");
  try {
    const payment = await db.payment.create({
      data: {
        merchantId: merchant.id,
        merchantRef: body.reference,
        amountUsdg: body.amount,
        metadata: body.metadata,
      },
    });
    return c.json(
      {
        id: payment.id,
        status: payment.status,
        amount: payment.amountUsdg,
        currency: "usdg",
      },
      201,
    );
  } catch {
    return c.json({ error: { code: "duplicate_reference" } }, 409);
  }
});

// Public (payment id is an unguessable capability): SDK config + status polling.
payments.get("/config", (c) =>
  c.json({
    web3authClientId: env.WEB3AUTH_CLIENT_ID,
    supportedCountries: Object.keys(FIAT_BY_COUNTRY),
  }),
);

payments.get("/:id", async (c) => {
  const p = await db.payment.findUnique({
    where: { id: c.req.param("id") },
    include: { merchant: { select: { name: true } } },
  });
  if (!p) return c.json({ error: { code: "not_found" } }, 404);
  return c.json({
    id: p.id,
    status: p.status,
    amount: p.amountUsdg,
    currency: "usdg",
    merchant: p.merchant.name,
    txHash: p.txHash,
    payerAccount: p.payerAccount,
    fiat: p.fiatAmountMinor
      ? { currency: p.fiatCurrency, amountMinor: p.fiatAmountMinor }
      : null,
  });
});

payments.post(
  "/:id/checkout",
  zValidator("json", checkoutSchema),
  async (c) => {
    const { payerAddress, email, country } = c.req.valid("json");
    const region = FIAT_BY_COUNTRY[country];
    if (!region) return c.json({ error: { code: "unsupported_region" } }, 422);

    const payment = await db.payment.findUnique({
      where: { id: c.req.param("id") },
      include: { merchant: true },
    });
    if (!payment) return c.json({ error: { code: "not_found" } }, 404);
    if (!["PENDING", "AWAITING_PAYMENT"].includes(payment.status)) {
      return c.json({ error: { code: "invalid_state" } }, 409);
    }

    // Refuse before the buyer is charged: if we can't pay the merchant, don't take the money.
    if (!(await hasLiquidity(payment.amountUsdg, payment.id))) {
      console.error(
        `[checkout ${payment.id}] refused: treasury cannot cover ${payment.amountUsdg} USDG`,
      );
      return c.json({ error: { code: "insufficient_liquidity" } }, 503);
    }

    // Build the sponsored UserOp up front. Never block checkout on it: without a signature we settle directly.
    let sponsored: Awaited<ReturnType<typeof prepareSponsoredOp>> | null = null;
    if (sponsoredEnabled) {
      try {
        sponsored = await prepareSponsoredOp({
          owner: payerAddress as `0x${string}`,
          merchant: payment.merchant.payoutAddress as `0x${string}`,
          amount: payment.amountUsdg,
        });
      } catch (err) {
        console.error(`[checkout ${payment.id}] sponsorship unavailable`, err);
      }
    }

    const rate = await usdRate(region.currency);
    const amountMinor = toMinor(payment.amountUsdg, rate);
    let accessCode: string | null = null;
    let stripeIntent: Awaited<ReturnType<typeof upsertPaymentIntent>> | null =
      null;
    if (region.provider === "stripe") {
      stripeIntent = await upsertPaymentIntent({
        intentId: payment.stripeIntentId,
        email,
        amountMinor,
        paymentId: payment.id,
        merchantId: payment.merchantId,
      });
    } else {
      ({ accessCode } = await initializeTransaction({
        email,
        amountMinor,
        reference: payment.id,
        metadata: { merchantId: payment.merchantId },
      }));
    }

    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "AWAITING_PAYMENT",
        fiatCurrency: region.currency,
        fiatAmountMinor: amountMinor,
        fxRate: rate,
        payerEmail: email,
        payerAddress,
        paystackAccess: accessCode,
        stripeIntentId: stripeIntent?.intentId, // undefined keeps any earlier intent
        payerAccount: sponsored?.payerAccount ?? null,
        userOp: (sponsored?.userOp as object | undefined) ?? undefined,
        userOpHash: sponsored?.userOpHash ?? null,
        userOpValidBefore: sponsored?.validBefore ?? null,
        userOpSignature: null, // any earlier signature belongs to a previous op
      },
    });
    return c.json({
      accessCode,
      stripe: stripeIntent
        ? {
            clientSecret: stripeIntent.clientSecret,
            publishableKey: env.STRIPE_PUBLISHABLE_KEY,
          }
        : null,
      fiat: { currency: region.currency, amountMinor },
      provider: region.provider,
      authorization: sponsored
        ? {
            userOpHash: sponsored.userOpHash,
            payerAccount: sponsored.payerAccount,
          }
        : null,
    });
  },
);

// The payer signs the userOpHash with their Web3Auth key. We verify it recovers to the owner before storing.
payments.post(
  "/:id/authorize",
  zValidator("json", authorizeSchema),
  async (c) => {
    const { signature } = c.req.valid("json");
    const p = await db.payment.findUnique({ where: { id: c.req.param("id") } });
    if (!p) return c.json({ error: { code: "not_found" } }, 404);
    if (p.status !== "AWAITING_PAYMENT" || !p.userOpHash || !p.payerAddress) {
      return c.json({ error: { code: "invalid_state" } }, 409);
    }
    const ok = await isValidOwnerSignature(
      p.payerAddress as `0x${string}`,
      p.userOpHash as `0x${string}`,
      signature as `0x${string}`,
    );
    if (!ok) return c.json({ error: { code: "invalid_signature" } }, 422);
    await db.payment.update({
      where: { id: p.id },
      data: { userOpSignature: signature },
    });
    return c.json({ ok: true });
  },
);
