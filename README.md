# Xavier

Accept USDG (Arbitrum) from customers who pay in local currency. Customers log in with Web3Auth, see the price in their own currency, and pay via Paystack. Xavier settles USDG to the merchant on-chain.

## Run

```bash
yarn install
cp apps/api/.env.example apps/api/.env   # fill values (incl. GOOGLE_CLIENT_ID, SESSION_SECRET)
yarn workspace @xavier/api db:push
yarn workspace @xavier/api seed         # prints pk/sk
yarn dev:api
```

Point Paystack's test webhook at `POST /webhooks/paystack`.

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

Flow: `checkout` builds the UserOp and returns its hash → the SDK has the payer sign it (Web3Auth) → `POST /v1/payments/:id/authorize` verifies the signature → on the Paystack webhook the server submits it.
If anything on that path is unavailable (no signature, expired, rejected, reverted), the worker pays the merchant with a direct treasury transfer instead, so a cleared payment is never left unsettled. `settlementMode` on the payment records which path was used.

Setup: create a Pimlico API key (+ optional sponsorship policy), set `PIMLICO_API_KEY` / `PIMLICO_SPONSORSHIP_POLICY_ID`, run `yarn workspace @xavier/api db:push`. The USDG token must implement EIP-3009 (`transferWithAuthorization`); startup of the first checkout verifies the EIP-712 domain against the token's `DOMAIN_SEPARATOR`.

## Merchant site and dashboard (`apps/web`)

A landing page, Google sign-in, and a dashboard where merchants get their API keys, set a payout address and see payments.

- **Sign-in:** Google Identity Services. The API verifies the Google ID token (issuer, audience, verified email) and sets its own `httpOnly` session cookie. Dashboard routes live under `/api/dashboard`, same-origin only, with a CSRF header on writes.
- **Keys:** the publishable key is created at sign-up. Secret keys are created or rolled from the dashboard, shown once and stored hashed. Payments can't be created until a payout address is set.
- **Google setup:** Google Cloud Console → Credentials → OAuth client (Web). Add `http://localhost:5173` and your `PUBLIC_URL` as authorized JavaScript origins, then set `GOOGLE_CLIENT_ID` and `SESSION_SECRET` (`openssl rand -hex 32`).

```bash
yarn workspace @xavier/api db:push   # schema changed: merchants gain googleSub, picture, nullable payout/secret
yarn dev:api                         # API on :8787
yarn workspace @xavier/web dev       # site on :5173 (proxies /api to :8787)
```

Production: `yarn workspace @xavier/web build`; the API serves `apps/web/dist` itself, so site and API share one origin.
Merchants created earlier by the seed script can sign in with Google using the same email.
