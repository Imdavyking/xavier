import { Hono } from "hono";
import { db } from "../lib/db.js";
import { verifySignature } from "../services/paystack.js";
import { settlePayment } from "../services/settlement.js";

export const webhooks = new Hono();

webhooks.post("/paystack", async (c) => {
  const raw = await c.req.text();
  if (!verifySignature(raw, c.req.header("x-paystack-signature"))) {
    return c.json({ error: { code: "invalid_signature" } }, 401);
  }
  const evt = JSON.parse(raw) as { event: string; data: { reference: string; amount: number; currency: string } };
  if (evt.event !== "charge.success") return c.json({ ok: true });

  const payment = await db.payment.findUnique({ where: { id: evt.data.reference } });
  if (!payment || payment.fiatAmountMinor == null) return c.json({ ok: true });

  // Never trust the event blindly: amount and currency must match the locked quote.
  if (evt.data.amount < payment.fiatAmountMinor || evt.data.currency !== payment.fiatCurrency) {
    await db.payment.update({ where: { id: payment.id }, data: { status: "FAILED", failureReason: "AMOUNT_MISMATCH" } });
    return c.json({ ok: true });
  }

  const moved = await db.payment.updateMany({
    where: { id: payment.id, status: "AWAITING_PAYMENT" },
    data: { status: "PAID" },
  });
  if (moved.count === 1) void settlePayment(payment.id); // ack fast, settle async
  return c.json({ ok: true });
});
