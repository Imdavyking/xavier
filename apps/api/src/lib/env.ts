import { z } from "zod";

const hex = (len: number) => new RegExp(`^0x[0-9a-fA-F]{${len}}$`);

export const env = z
  .object({
    PORT: z.coerce.number().default(8787),
    DATABASE_URL: z.string(),
    PAYSTACK_SECRET_KEY: z.string().startsWith("sk_"),
    // Stripe (US buyers). Leave unset to disable.
    STRIPE_SECRET_KEY: z.string().startsWith("sk_").optional(),
    STRIPE_PUBLISHABLE_KEY: z.string().startsWith("pk_").optional(),
    STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_").optional(),
    WEB3AUTH_CLIENT_ID: z.string().min(1),
    ARB_RPC_URL: z.string().url(),
    USDG_ADDRESS: z.string().regex(hex(40)),
    USDG_DECIMALS: z.coerce.number().int().default(6),
    TREASURY_PRIVATE_KEY: z.string().regex(hex(64)),
    // Merchant dashboard: Google Identity Services client id + secret used to sign session cookies.
    GOOGLE_CLIENT_ID: z.string().min(1),
    SESSION_SECRET: z.string().min(32),
    PUBLIC_URL: z.string().url().default("http://localhost:8787"),
    FX_MARKUP_BPS: z.coerce.number().int().min(0).default(150),
    // Pimlico bundler + paymaster. If unset, payments settle with a direct treasury transfer (no payer-sender).
    PIMLICO_API_KEY: z.string().min(1).optional(),
    // Optional: sponsorship policy created in the Pimlico dashboard (spend caps, allowed contracts, etc.).
    // PIMLICO_SPONSORSHIP_POLICY_ID: z.string().min(1).optional(),
    // How long the treasury's EIP-3009 funding authorization (and thus the signed UserOp) stays valid.
    AUTH_VALIDITY_SECONDS: z.coerce.number().int().min(120).default(1200),
  })
  .parse(process.env);
