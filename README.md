# Xavier

Accept USDG (Arbitrum) from customers who pay in their local currency. Customers log in with Web3Auth, see the price in their own currency, and pay by card or bank through **Paystack** (Nigeria, NGN) or **Stripe** (United States, USD). Xavier settles USDG to the merchant on-chain.

## Problem

Merchants who want dollar-denominated, on-chain revenue have a hard time getting it from ordinary customers:

- **Customers pay in local currency.** Most buyers hold naira or dollars in a bank account or on a card. They don't hold stablecoins, and asking them to buy some first loses the sale.
- **Wallets and gas are a wall.** Paying on-chain means installing a wallet, managing keys and holding ETH for gas before a single transfer works.
- **Merchants carry the integration burden.** Accepting card or bank payments, converting the money, and then paying out on-chain means stitching together a payment processor, an FX source and a settlement flow, and handling every failure in between.

## Solution

Xavier sits between the buyer's local payment and the merchant's on-chain payout:

- The buyer logs in with email or Google (Web3Auth), sees the price in their own currency, and pays with a normal card or bank payment through Paystack (NGN) or Stripe (USD).
- Gas is sponsored, so the buyer never holds ETH or USDG.
- Once the payment clears, Xavier settles USDG to the merchant's payout address on Arbitrum. If the sponsored path fails, the treasury pays the merchant directly, so a cleared payment is never left unsettled.
- Merchants integrate with one SDK call or a drop-in pay button and get paid in USDG.

## Repo layout

| Path           | What it is                                                              |
| -------------- | ----------------------------------------------------------------------- |
| `apps/api`     | Hono API: payments, quotes, webhooks, settlement worker, dashboard API. |
| `apps/web`     | Merchant site and dashboard (Vite + React).                             |
| `apps/store`   | Demo store that uses the SDK.                                           |
| `packages/sdk` | `@xaviersdk/sdk`: pay button and checkout flow for merchants.           |

## Run

```bash
yarn install
cp apps/api/.env.example apps/api/.env   # fill values (incl. GOOGLE_CLIENT_ID, SESSION_SECRET)
yarn workspace @xavier/api db:push
yarn workspace @xavier/api seed         # prints pk/sk
yarn dev:api
```

`PAYSTACK_SECRET_KEY` is required even if you only plan to sell in the US. Stripe is optional (see below).

## Payment providers

The buyer's country decides the currency and provider. The SDK detects it from the browser locale (override with `country: "US"` in the `Xavier` config), and the API rejects unsupported countries with `unsupported_region`.

| Country | Currency | Provider | Enabled when                          |
| ------- | -------- | -------- | ------------------------------------- |
| NG      | NGN      | Paystack | Always                                |
| US      | USD      | Stripe   | All three Stripe env vars are set     |

### Paystack

Set `PAYSTACK_SECRET_KEY`, then point Paystack's webhook at `POST /webhooks/paystack` (event `charge.success`).

### Stripe

Set all three in `apps/api/.env`:

```bash
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

If any one is missing, the US is not offered and Stripe is skipped entirely.

1. In the Stripe dashboard, add a webhook endpoint at `<API URL>/webhooks/stripe` for the `payment_intent.succeeded` event. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
2. For local development, forward events with the Stripe CLI and use the `whsec_...` it prints:

   ```bash
   stripe listen --forward-to localhost:8787/webhooks/stripe
   ```

3. Test with card `4242 4242 4242 4242`, any future expiry, any CVC.

How it works:

- `POST /v1/payments/:id/checkout` creates (or re-prices) a single PaymentIntent in USD for the payment and returns its `clientSecret` and your publishable key. A payment never has two chargeable intents.
- The SDK opens a card modal using Stripe Elements and confirms the payment in place (no redirects).
- The webhook verifies Stripe's signature (HMAC-SHA256, 5-minute tolerance), then checks the amount received against the locked quote and the currency. A mismatch marks the payment `FAILED` with `AMOUNT_MISMATCH`. Otherwise the payment moves to `PAID` and settlement starts.
- Paystack and Stripe share the same confirmation and settlement path.

Stripe's minimum USD charge is $0.50, so very small USDG amounts can't be paid with a US card.

## Merchant usage

```ts
import { Xavier } from "@xaviersdk/sdk";
const xavier = new Xavier({ publishableKey: "xv_pk_..." });
const result = await xavier.pay({ currency: "usdg", amount: "2" });
```

Recommended in production: create the payment server-side with your secret key (`POST /v1/payments`) and call `xavier.pay({ paymentId })`.

## Sponsored settlement (Pimlico)

When a payer clears the local-currency payment, USDG reaches the merchant in **one ERC-4337 UserOp sent by the payer's smart account** (SimpleAccount v0.7, owner = their Web3Auth key):

1. `USDG.transferWithAuthorization(treasury → payerAccount)`: EIP-3009, signed off-chain by the treasury
2. `USDG.transfer(payerAccount → merchant)`

Gas is paid by Pimlico's paymaster. The payer never holds ETH or USDG. The treasury is a plain EOA that only holds USDG and needs no ETH.

Flow: `checkout` builds the UserOp and returns its hash → the SDK has the payer sign it (Web3Auth) → `POST /v1/payments/:id/authorize` verifies the signature → when the Paystack or Stripe webhook confirms payment, the server submits it.
If anything on that path is unavailable (no signature, expired, rejected, reverted), the worker pays the merchant with a direct treasury transfer instead, so a cleared payment is never left unsettled. `settlementMode` on the payment records which path was used.

Setup: create a Pimlico API key (+ optional sponsorship policy), set `PIMLICO_API_KEY` / `PIMLICO_SPONSORSHIP_POLICY_ID`, run `yarn workspace @xavier/api db:push`. The USDG token must implement EIP-3009 (`transferWithAuthorization`); startup of the first checkout verifies the EIP-712 domain against the token's `DOMAIN_SEPARATOR`.

## Merchant site and dashboard (`apps/web`)

A landing page, Google sign-in, and a dashboard where merchants get their API keys, set a payout address and see payments.

- **Sign-in:** Google Identity Services. The API verifies the Google ID token (issuer, audience, verified email) and sets its own `httpOnly` session cookie. Dashboard routes live under `/api/dashboard`, same-origin only, with a CSRF header on writes.
- **Keys:** the publishable key is created at sign-up. Secret keys are created or rolled from the dashboard, shown once and stored hashed. Payments can't be created until a payout address is set.
- **Google setup:** Google Cloud Console → Credentials → OAuth client (Web). Add `http://localhost:5173` and your `PUBLIC_URL` as authorized JavaScript origins, then set `GOOGLE_CLIENT_ID` and `SESSION_SECRET` (`openssl rand -hex 32`).

```bash
yarn workspace @xavier/api db:push   # re-run after pulling schema changes
yarn dev:api                         # API on :8787
yarn workspace @xavier/web dev       # site on :5173 (proxies /api to :8787)
```

Production: `yarn workspace @xavier/web build`; the API serves `apps/web/dist` itself, so site and API share one origin.
Merchants created earlier by the seed script can sign in with Google using the same email.