import { Hono } from "hono";
import { db } from "../lib/db.js";
import { verifySignature } from "../services/paystack.js";
import { settlePayment } from "../services/settlement.js";

export const webhooks = new Hono();

webhooks.post("/paystack", async (c) => {
  const raw = await c.req.text();
  const sig = c.req.header("x-paystack-signature");

  // Temporary debug logging: remove the headers/body/row logs once the problem is found.
  console.log(
    "[webhook] headers",
    JSON.stringify(Object.fromEntries(c.req.raw.headers)),
  );
  console.log("[webhook] body", raw);
  console.log(
    `[webhook] HIT ${raw.length} bytes, signature header ${sig ? "present" : "MISSING"}`,
  );

  if (!verifySignature(raw, sig)) {
    console.warn(
      "[webhook] REJECTED: signature mismatch. PAYSTACK_SECRET_KEY must be the key of the same account and mode that took the payment",
    );
    return c.json({ error: { code: "invalid_signature" } }, 401);
  }
  console.log("[webhook] signature OK");

  let evt: {
    event: string;
    data: { reference: string; amount: number; currency: string };
  };
  try {
    evt = JSON.parse(raw);
  } catch {
    console.error("[webhook] body is not valid JSON");
    return c.json({ error: { code: "bad_request" } }, 400);
  }
  console.log(
    `[webhook] event=${evt.event} reference=${evt.data?.reference} amount=${evt.data?.amount} currency=${evt.data?.currency}`,
  );

  if (evt.event !== "charge.success") {
    console.log("[webhook] ignored: not a charge.success event");
    return c.json({ ok: true });
  }

  const payment = await db.payment.findUnique({
    where: { id: evt.data.reference },
  });
  if (!payment) {
    console.warn(
      `[webhook] no payment found for reference ${evt.data.reference}`,
    );
    return c.json({ ok: true });
  }
  console.log("[webhook] payment row", JSON.stringify(payment, null, 2));

  if (payment.fiatAmountMinor == null) {
    console.warn(
      `[webhook] payment ${payment.id} has no locked fiat amount (checkout never saved)`,
    );
    return c.json({ ok: true });
  }
  console.log(
    `[webhook] payment ${payment.id} status=${payment.status} expected=${payment.fiatAmountMinor} ${payment.fiatCurrency}`,
  );

  // Never trust the event blindly: amount and currency must match the locked quote.
  if (
    evt.data.amount < payment.fiatAmountMinor ||
    evt.data.currency !== payment.fiatCurrency
  ) {
    console.error(
      `[webhook] AMOUNT_MISMATCH: got ${evt.data.amount} ${evt.data.currency}, expected ${payment.fiatAmountMinor} ${payment.fiatCurrency}`,
    );
    await db.payment.update({
      where: { id: payment.id },
      data: { status: "FAILED", failureReason: "AMOUNT_MISMATCH" },
    });
    return c.json({ ok: true });
  }

  const moved = await db.payment.updateMany({
    where: { id: payment.id, status: "AWAITING_PAYMENT" },
    data: { status: "PAID" },
  });
  console.log("[webhook] updateMany result", JSON.stringify(moved));
  console.log(
    `[webhook] AWAITING_PAYMENT -> PAID updated ${moved.count} row(s)`,
  );

  if (moved.count === 1) {
    // ack fast, settle async; log if settlement throws instead of losing the error
    settlePayment(payment.id).catch((err) =>
      console.error(`[webhook] settlePayment ${payment.id} threw`, err),
    );
  } else {
    console.log(
      `[webhook] not settling: payment was already ${payment.status}`,
    );
  }
  return c.json({ ok: true });
});
