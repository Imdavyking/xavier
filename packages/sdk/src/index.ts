import { createHttp } from "./http.js";
import { openPaystack } from "./paystack.js";
import { openStripe } from "./stripe.js";
import { confirmPayment } from "./ui.js";
import { connectWallet } from "./wallet.js";
import { formatMoney } from "./format.js";
import {
  XavierError,
  type PayItem,
  type PayWithIdInput,
  type PaymentResult,
  type PaymentStatus,
  type Quote,
  type XavierConfig,
} from "./types.js";

export * from "./types.js";
export {
  mountPayButton,
  type PayButtonOptions,
  type PayButtonHandle,
} from "./button.js";
export { formatMoney } from "./format.js";

const DEFAULT_API = "https://xavier-wz5w.onrender.com";
const TERMINAL: PaymentStatus[] = ["SETTLED", "FAILED"];

const regionFromLocale = () =>
  new Intl.Locale(navigator.language).maximize().region ?? "NG";

export class Xavier {
  private http: ReturnType<typeof createHttp>;
  private country: string;

  constructor(config: XavierConfig) {
    if (!config.publishableKey.startsWith("xv_pk_"))
      throw new XavierError("API_ERROR", "Invalid publishable key");
    this.http = createHttp(config.apiUrl ?? DEFAULT_API, config.publishableKey);
    this.country = (config.country ?? regionFromLocale()).toUpperCase();
  }

  /** Fiat price for a payment in the buyer's country, without connecting a wallet. Used by the pay button. */
  async quote(input: PayItem | PayWithIdInput): Promise<Quote> {
    const amount =
      "paymentId" in input
        ? (
            await this.http<{ amount: string }>(
              `/v1/payments/${input.paymentId}`,
            )
          ).amount
        : input.amount;
    const res = await this.http<{
      fiat: { currency: string; amountMinor: number };
      available?: boolean;
    }>(
      `/v1/quote?amount=${encodeURIComponent(amount)}&currency=usdg&country=${this.country}`,
    );
    return {
      amount,
      fiat: res.fiat,
      formatted: formatMoney(res.fiat.amountMinor, res.fiat.currency),
      available: res.available !== false, // older API versions omit the flag
    };
  }

  async pay(input: PayItem | PayWithIdInput): Promise<PaymentResult> {
    const created =
      "paymentId" in input
        ? { id: input.paymentId }
        : await this.http<{ id: string }>("/v1/payments", {
            method: "POST",
            body: input,
          });

    const config = await this.http<{ web3authClientId: string }>(
      "/v1/payments/config",
    );
    const wallet = await connectWallet(config.web3authClientId);

    const checkout = await this.http<{
      accessCode: string | null;
      stripe?: { clientSecret: string; publishableKey: string } | null;
      fiat: { currency: string; amountMinor: number };
      authorization: {
        userOpHash: `0x${string}`;
        payerAccount: `0x${string}`;
      } | null;
    }>(`/v1/payments/${created.id}/checkout`, {
      method: "POST",
      body: {
        payerAddress: wallet.address,
        email: wallet.email,
        country: this.country,
      },
    });
    const summary = await this.http<{ merchant: string; amount: string }>(
      `/v1/payments/${created.id}`,
    );

    const confirmed = await confirmPayment({
      merchant: summary.merchant,
      fiat: formatMoney(checkout.fiat.amountMinor, checkout.fiat.currency),
      usdg: summary.amount,
    });
    if (!confirmed) throw new XavierError("USER_CANCELLED");

    // Sign the sponsored transfer so USDG arrives on-chain from the payer's account. Best-effort: if signing
    // or the API call fails, Xavier still settles the merchant (direct from treasury) once payment clears.
    if (checkout.authorization) {
      try {
        const signature = await wallet.signHash(
          checkout.authorization.userOpHash,
        );
        await this.http(`/v1/payments/${created.id}/authorize`, {
          method: "POST",
          body: { signature },
        });
      } catch {
        /* fall back to direct settlement */
      }
    }

    if (checkout.stripe) {
      await openStripe(
        checkout.stripe.clientSecret,
        checkout.stripe.publishableKey,
      );
    } else {
      await openPaystack(checkout.accessCode!);
    }
    return this.waitForSettlement(created.id);
  }

  private async waitForSettlement(
    id: string,
    timeoutMs = 5 * 60_000,
  ): Promise<PaymentResult> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const p = await this.http<{
        id: string;
        status: PaymentStatus;
        txHash: string | null;
      }>(`/v1/payments/${id}`);
      if (TERMINAL.includes(p.status)) {
        if (p.status === "FAILED") throw new XavierError("PAYMENT_FAILED");
        return { id: p.id, status: p.status, txHash: p.txHash };
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new XavierError("TIMEOUT");
  }
}
