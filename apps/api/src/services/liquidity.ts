import { erc20Abi, parseUnits } from "viem";
import { USDG, publicClient, treasury } from "../lib/chain.js";
import { db } from "../lib/db.js";
import { env } from "../lib/env.js";

const BALANCE_TTL_MS = 10_000;
/** How long an unpaid checkout keeps USDG reserved (covers the Paystack window; abandoned checkouts then release it). */
const CHECKOUT_HOLD_MS = 30 * 60_000;

let cached: { at: number; value: bigint } | null = null;

/** Fresh on-chain treasury USDG balance. Used by settlement, which must never act on a stale number. */
export const readTreasuryBalance = () =>
  publicClient.readContract({
    address: USDG,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [treasury.address],
  });

async function cachedBalance(): Promise<bigint> {
  if (!cached || Date.now() - cached.at > BALANCE_TTL_MS) {
    cached = { at: Date.now(), value: await readTreasuryBalance() };
  }
  return cached.value;
}

/** USDG already promised to other in-flight payments (paid-but-unsettled, or checkout opened recently). */
async function committed(excludeId?: string): Promise<bigint> {
  const rows = await db.payment.findMany({
    where: {
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: [
        { status: { in: ["PAID", "SETTLING"] } },
        {
          status: "AWAITING_PAYMENT",
          updatedAt: { gt: new Date(Date.now() - CHECKOUT_HOLD_MS) },
        },
      ],
    },
    select: { amountUsdg: true },
  });
  return rows.reduce(
    (sum: any, r: any) => sum + parseUnits(r.amountUsdg, env.USDG_DECIMALS),
    0n,
  );
}

/**
 * Can the treasury cover `amount` on top of everything it has already promised?
 * Fails open if the chain can't be read: settlement retries (see settlement.ts) cover that case.
 * Not a hard reservation: two checkouts in the same instant can both pass.
 */
export async function hasLiquidity(
  amount: string,
  excludeId?: string,
): Promise<boolean> {
  try {
    const [balance, owed] = await Promise.all([
      cachedBalance(),
      committed(excludeId),
    ]);
    return balance - owed >= parseUnits(amount, env.USDG_DECIMALS);
  } catch (err) {
    console.error("[liquidity] check failed, allowing", err);
    return true;
  }
}
