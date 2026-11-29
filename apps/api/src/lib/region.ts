/** Countries Xavier can charge in, and the fiat currency / provider used for each. */
export const FIAT_BY_COUNTRY: Record<
  string,
  { currency: string; provider: "paystack" }
> = {
  NG: { currency: "NGN", provider: "paystack" },
};
