import type { Merchant, Payment } from "@prisma/client";
import { createWalletClient, erc20Abi, parseUnits } from "viem";
import {
  USDG,
  chain,
  publicClient,
  transport,
  treasury,
} from "../lib/chain.js";
import { db } from "../lib/db.js";
import { env } from "../lib/env.js";
import { readTreasuryBalance } from "./liquidity.js";
import {
  awaitOp,
  isDefinitiveRejection,
  lookupOp,
  sendSignedOp,
  sponsoredEnabled,
} from "./sponsored.js";

/**
 * Settlement strategy:
 *  1. Sponsored (preferred): submit the payer-signed UserOp → merchant sees USDG from the payer's smart account.
 *  2. Direct treasury transfer (fallback): used only when the sponsored path is provably not going to pay
 *     (no signature, expired, rejected before acceptance, or reverted). The merchant is always paid exactly once.
 */
export interface Settler {
  settle(args: { to: `0x${string}`; amount: string }): Promise<`0x${string}`>;
}

const wallet = createWalletClient({ account: treasury, chain, transport });

/** Nothing was sent and nothing moved: safe to try again later (e.g. the treasury needs topping up). */
export class RetryableSettlementError extends Error {}

/** Paid payments are retried this long before being marked FAILED for manual handling. */
const RETRY_WINDOW_MS = 48 * 3600_000;

export const treasurySettler: Settler = {
  async settle({ to, amount }) {
    if ((await readTreasuryBalance()) < parseUnits(amount, env.USDG_DECIMALS)) {
      throw new RetryableSettlementError("TREASURY_INSUFFICIENT_USDG");
    }
    const hash = await wallet.writeContract({
      address: USDG,
      abi: erc20Abi,
      functionName: "transfer",
      args: [to, parseUnits(amount, env.USDG_DECIMALS)],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("TX_REVERTED");
    return hash;
  },
};

type FullPayment = Payment & { merchant: Merchant };
const nowSec = () => Math.floor(Date.now() / 1000);

const markSettled = (
  id: string,
  txHash: string,
  mode: "sponsored" | "direct",
) =>
  db.payment.update({
    where: { id },
    data: { status: "SETTLED", txHash, settlementMode: mode },
  });

const markFailed = (id: string, err: unknown) =>
  db.payment.update({
    where: { id },
    data: {
      status: "FAILED",
      failureReason: err instanceof Error ? err.message : "UNKNOWN",
    },
  });

async function settleDirect(p: FullPayment, settler: Settler) {
  try {
    const txHash = await settler.settle({
      to: p.merchant.payoutAddress as `0x${string}`,
      amount: p.amountUsdg,
    });
    await markSettled(p.id, txHash, "direct");
  } catch (err) {
    if (
      err instanceof RetryableSettlementError &&
      Date.now() - p.createdAt.getTime() < RETRY_WINDOW_MS
    ) {
      // The buyer has paid: keep the payment PAID so reconcile() retries it (e.g. after a treasury top-up).
      console.error(`[settle ${p.id}] will retry: ${err.message}`);
      await db.payment.update({
        where: { id: p.id },
        data: {
          status: "PAID",
          settlementMode: null,
          failureReason: err.message,
        },
      });
      return;
    }
    await markFailed(p.id, err);
  }
}

/** Returns true when the sponsored path has fully handled the payment (settled, or left pending for the reconciler). */
async function settleSponsored(p: FullPayment): Promise<boolean> {
  if (
    !sponsoredEnabled ||
    !p.userOp ||
    !p.userOpSignature ||
    !p.userOpHash ||
    p.userOpValidBefore == null
  )
    return false;
  if (nowSec() >= p.userOpValidBefore - 30) return false; // authorization (and op) about to expire / expired

  await db.payment.update({
    where: { id: p.id },
    data: { settlementMode: "sponsored" },
  });
  try {
    await sendSignedOp(p.userOp, p.userOpSignature as `0x${string}`);
  } catch (err) {
    console.error(`[settle ${p.id}] sponsored send failed`, err);
    if (isDefinitiveRejection(err)) return false; // not accepted → safe to fall back
    return true; // ambiguous → reconciler decides using the op hash / expiry
  }

  const out = await awaitOp(p.userOpHash as `0x${string}`, 45_000);
  if (out.state === "success") {
    await markSettled(p.id, out.txHash, "sponsored");
    return true;
  }
  if (out.state === "reverted") return false; // batch is atomic: nothing moved
  return true; // still pending; reconciler will finish
}

export async function settlePayment(
  paymentId: string,
  settler: Settler = treasurySettler,
) {
  // Atomic claim: only one worker can move PAID → SETTLING.
  const claimed = await db.payment.updateMany({
    where: { id: paymentId, status: "PAID" },
    data: { status: "SETTLING" },
  });
  if (claimed.count !== 1) return;

  const payment = await db.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { merchant: true },
  });
  try {
    if (await settleSponsored(payment)) return;
  } catch (err) {
    console.error(`[settle ${paymentId}] sponsored path error`, err);
  }
  await db.payment.update({
    where: { id: paymentId },
    data: { settlementMode: "direct" },
  });
  await settleDirect(payment, settler);
  // TODO: enqueue merchant email notification
}

/** Finish what crashes or slow bundlers left behind. Safe to run on multiple instances (claims are atomic). */
export async function reconcile() {
  const now = Date.now();

  // PAID but never picked up (process died after the webhook ack).
  const stuckPaid = await db.payment.findMany({
    where: { status: "PAID", updatedAt: { lt: new Date(now - 30_000) } },
    select: { id: true },
    take: 50,
  });
  for (const { id } of stuckPaid) await settlePayment(id);

  // Sponsored ops we couldn't confirm in time.
  const pending = await db.payment.findMany({
    where: {
      status: "SETTLING",
      settlementMode: "sponsored",
      userOpHash: { not: null },
      updatedAt: { lt: new Date(now - 60_000) },
    },
    include: { merchant: true },
    take: 50,
  });
  for (const p of pending) {
    const out = await lookupOp(p.userOpHash as `0x${string}`);
    if (out.state === "success") {
      await markSettled(p.id, out.txHash, "sponsored");
      continue;
    }
    // Reverted, or never landed and can no longer land (funding authorization expired) → pay directly, once.
    const dead =
      out.state === "reverted" || nowSec() > (p.userOpValidBefore ?? 0) + 60;
    if (!dead) continue;
    const claim = await db.payment.updateMany({
      where: { id: p.id, status: "SETTLING", settlementMode: "sponsored" },
      data: { settlementMode: "direct" },
    });
    if (claim.count === 1) await settleDirect(p, treasurySettler);
  }
}

export function startSettlementWorker(intervalMs = 15_000) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await reconcile();
    } catch (err) {
      console.error("[reconcile]", err);
    } finally {
      running = false;
    }
  }, intervalMs).unref();
}
