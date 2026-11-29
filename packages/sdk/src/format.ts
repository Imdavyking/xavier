/** Formats minor units (kobo, cents) as a currency string, e.g. 3500000 NGN -> "₦35,000". */
export function formatMoney(
  minor: number,
  currency: string,
  locale?: string,
): string {
  const major = minor / 100;
  const loc =
    currency === "NGN"
      ? "en-NG"
      : (locale ??
        (typeof navigator !== "undefined" ? navigator.language : "en"));
  return new Intl.NumberFormat(loc, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: Number.isInteger(major) ? 0 : 2,
  }).format(major);
}
