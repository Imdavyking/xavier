# Xavier

Accept USDG (Arbitrum) from customers who pay in their local currency. Customers log in with Web3Auth, see the price in their own currency, and pay by card or bank through **Paystack** (Nigeria, NGN) or **Stripe** (United States, USD). Xavier settles USDG to the merchant on-chain.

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