import { useState } from "react";
import { Xavier } from "@xaviersdk/sdk";

const xavier = new Xavier({
  publishableKey: "xv_pk_9d187e64ab8625d7f50003d4ef8f6e2f",
  country: "NG",
});

const PRODUCTS = [
  {
    id: 1,
    name: "Wireless Headphones",
    description: "Premium noise-cancelling headphones with 30h battery life.",
    price: "25.00",
    image:
      "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=400&q=80",
    tag: "Best Seller",
  },
  {
    id: 2,
    name: "Mechanical Keyboard",
    description:
      "Compact TKL keyboard with tactile switches and RGB backlight.",
    price: "55.00",
    image:
      "https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=400&q=80",
    tag: "New",
  },
  {
    id: 3,
    name: "USB-C Hub",
    description: "7-in-1 hub with HDMI 4K, 3× USB-A, SD card, and 100W PD.",
    price: "18.00",
    image:
      "https://images.unsplash.com/photo-1593642632559-0c6d3fc62b89?w=400&q=80",
    tag: null,
  },
];

function StatusBadge({ status }) {
  const map = {
    pending: "bg-yellow-100 text-yellow-800",
    success: "bg-green-100 text-green-800",
    error: "bg-red-100 text-red-800",
  };
  const label = { pending: "Processing…", success: "Paid", error: "Failed" };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${map[status]}`}
    >
      {status === "pending" && (
        <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24" fill="none">
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8v8z"
          />
        </svg>
      )}
      {label[status]}
    </span>
  );
}

function ProductCard({ product, onPay }) {
  const [state, setState] = useState("idle"); // idle | pending | success | error
  const [result, setResult] = useState(null);

  async function handlePay() {
    setState("pending");
    setResult(null);
    try {
      const res = await xavier.pay({
        currency: "usdg",
        amount: product.price,
        reference: `order_${Date.now()}`,
        metadata: { item: product.name, sku: String(product.id) },
      });
      setResult(res);
      setState("success");
    } catch (err) {
      setResult({ message: err?.message ?? "Payment failed." });
      setState("error");
    }
  }

  function reset() {
    setState("idle");
    setResult(null);
  }

  return (
    <div className="flex flex-col rounded-2xl border border-gray-200 bg-white shadow-sm overflow-hidden transition hover:shadow-md">
      <div className="relative">
        <img
          src={product.image}
          alt={product.name}
          className="h-52 w-full object-cover"
        />
        {product.tag && (
          <span className="absolute top-3 left-3 rounded-full bg-indigo-600 px-2.5 py-0.5 text-xs font-semibold text-white">
            {product.tag}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-gray-900 leading-snug">
            {product.name}
          </h2>
          <span className="shrink-0 text-sm font-bold text-indigo-600">
            ${product.price} USDG
          </span>
        </div>
        <p className="text-sm text-gray-500 leading-relaxed">
          {product.description}
        </p>

        {state === "idle" && (
          <button
            onClick={handlePay}
            className="mt-auto w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 active:scale-95 transition"
          >
            Pay with USDG
          </button>
        )}

        {state === "pending" && (
          <div className="mt-auto flex items-center justify-center gap-2 rounded-xl bg-indigo-50 py-2.5">
            <StatusBadge status="pending" />
          </div>
        )}

        {state === "success" && (
          <div className="mt-auto space-y-2 rounded-xl bg-green-50 p-3 text-xs">
            <div className="flex items-center justify-between">
              <StatusBadge status="success" />
              <button
                onClick={reset}
                className="text-gray-400 hover:text-gray-600 text-xs underline"
              >
                Reset
              </button>
            </div>
            {result?.id && (
              <p className="text-gray-600 break-all">
                <span className="font-medium">Payment ID:</span> {result.id}
              </p>
            )}
            {result?.txHash && (
              <p className="text-gray-600 break-all">
                <span className="font-medium">Tx:</span>{" "}
                <a
                  href={`https://sepolia.arbiscan.io/tx/${result.txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-600 hover:underline"
                >
                  {result.txHash.slice(0, 10)}…{result.txHash.slice(-6)}
                </a>
              </p>
            )}
            {result && (
              <details className="text-gray-500">
                <summary className="cursor-pointer select-none font-medium">
                  Raw response
                </summary>
                <pre className="mt-1 overflow-x-auto text-[10px]">
                  {JSON.stringify(result, null, 2)}
                </pre>
              </details>
            )}
          </div>
        )}

        {state === "error" && (
          <div className="mt-auto space-y-2 rounded-xl bg-red-50 p-3 text-xs">
            <div className="flex items-center justify-between">
              <StatusBadge status="error" />
              <button
                onClick={reset}
                className="text-gray-400 hover:text-gray-600 text-xs underline"
              >
                Retry
              </button>
            </div>
            <p className="text-red-700">{result?.message}</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200">
        <div className="mx-auto max-w-5xl px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xl font-bold text-indigo-600">Xavier</span>
            <span className="text-xs rounded-full bg-indigo-100 text-indigo-700 px-2 py-0.5 font-medium">
              Demo Store
            </span>
          </div>
          <span className="text-xs text-gray-400">
            Testnet · Arbitrum Sepolia
          </span>
        </div>
      </header>

      {/* Hero */}
      <div className="bg-indigo-600 text-white">
        <div className="mx-auto max-w-5xl px-4 py-10">
          <h1 className="text-2xl font-bold">Pay with USDG</h1>
          <p className="mt-1 text-indigo-200 text-sm">
            A demo store powered by the Xavier SDK. Click any "Pay with USDG"
            button to test the payment flow.
          </p>
        </div>
      </div>

      {/* Products */}
      <main className="mx-auto max-w-5xl px-4 py-10">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {PRODUCTS.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-200 py-6 text-center text-xs text-gray-400">
        Xavier SDK Demo — not a real store
      </footer>
    </div>
  );
}
