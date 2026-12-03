import { backendurl } from "./constants";

export interface Merchant {
  id: string;
  name: string;
  email: string;
  picture: string | null;
  payoutAddress: string | null;
  publishableKey: string;
  secretKeyHint: string | null;
  allowClientAmounts: boolean;
}
export type PaymentStatus =
  | "PENDING"
  | "AWAITING_PAYMENT"
  | "PAID"
  | "SETTLING"
  | "SETTLED"
  | "FAILED";
export interface PaymentRow {
  id: string;
  status: PaymentStatus;
  amountUsdg: string;
  reference: string | null;
  fiat: { currency: string; amountMinor: number } | null;
  payerEmail: string | null;
  payerAccount: string | null;
  txHash: string | null;
  settlementMode: string | null;
  failureReason: string | null;
  createdAt: string;
  metadata: Record<string, string> | null;
}
export interface Overview {
  windowDays: number;
  settledCount: number;
  volumeUsdg: string;
  byStatus: Record<string, number>;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

const TOKEN_KEY = "xv_token";
export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};
export const setToken = (t: string | null) => {
  try {
    t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY);
  } catch {}
};

export async function api<T>(
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const token = getToken();
  const res = await fetch(`${backendurl}/api/dashboard${path}`, {
    method: init?.method ?? "GET",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: { code?: string };
  } & T;
  if (res.status === 401 && token) setToken(null); // expired or invalid token
  if (!res.ok)
    throw new ApiError(res.status, json.error?.code ?? `http_${res.status}`);
  return json;
}

export const EXPLORER_TX = "https://sepolia.arbiscan.io/tx/";
export const shorten = (v: string, a = 6, b = 4) =>
  v.length > a + b + 1 ? `${v.slice(0, a)}…${v.slice(-b)}` : v;
/** Formats a minor-unit amount in any ISO currency, using the viewer's locale and the currency's own decimals. */
export const money = (minor: number, currency: string) => {
  const f = new Intl.NumberFormat(undefined, { style: "currency", currency });
  const digits = f.resolvedOptions().maximumFractionDigits ?? 2;
  return f.format(minor / 10 ** digits);
};
