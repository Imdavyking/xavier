import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, NavLink, Route, Routes } from "react-router-dom";
import {
  ApiError,
  EXPLORER_TX,
  api,
  money,
  shorten,
  type Merchant,
  type Overview,
  type PaymentRow,
  type PaymentStatus,
} from "../api";
import { useAuth } from "../auth";

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (id: string, text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(id);
        setTimeout(() => setCopied((c) => (c === id ? null : c)), 1800);
      })
      .catch(() => {});
  };
  return { copied, copy };
}

const STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: "Created",
  AWAITING_PAYMENT: "Awaiting payment",
  PAID: "Paid",
  SETTLING: "Settling",
  SETTLED: "Settled",
  FAILED: "Failed",
};
const Status = ({ s }: { s: PaymentStatus }) => (
  <span className={`pill pill-${s.toLowerCase()}`}>{STATUS_LABEL[s]}</span>
);

// ---- Overview -----------------------------------------------------------------------------------

function Overview({ merchant }: { merchant: Merchant }) {
  const [data, setData] = useState<Overview | null>(null);
  const [recent, setRecent] = useState<PaymentRow[] | null>(null);
  useEffect(() => {
    api<Overview>("/overview")
      .then(setData)
      .catch(() => {});
    api<{ payments: PaymentRow[] }>("/payments?limit=5")
      .then((r) => setRecent(r.payments))
      .catch(() => setRecent([]));
  }, []);

  const tasks = [
    {
      done: Boolean(merchant.payoutAddress),
      label: "Add your payout address",
      to: "settings",
      hint: "Where Xavier sends your USDG.",
    },
    {
      done: Boolean(merchant.secretKeyHint),
      label: "Create a secret key",
      to: "keys",
      hint: "Used on your server to create payments.",
    },
    {
      done: (data?.byStatus && Object.keys(data.byStatus).length > 0) ?? false,
      label: "Take a test payment",
      to: "keys",
      hint: "Add the SDK to your checkout and pay with a Paystack test card.",
    },
  ];
  const remaining = tasks.filter((t) => !t.done).length;

  return (
    <>
      {remaining > 0 && (
        <section className="setup" aria-labelledby="setup-h">
          <h2 id="setup-h">Finish setting up</h2>
          <ul>
            {tasks.map((t) => (
              <li key={t.label} className={t.done ? "done" : ""}>
                <span className="check" aria-hidden="true">
                  {t.done ? "✓" : ""}
                </span>
                <div>
                  {t.done ? (
                    <span>{t.label}</span>
                  ) : (
                    <Link to={t.to}>{t.label}</Link>
                  )}
                  <small>{t.hint}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="stats" aria-label="Last 30 days">
        <div>
          <span>Received, last 30 days</span>
          <strong>
            {data
              ? `${Number(data.volumeUsdg).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDG`
              : "–"}
          </strong>
        </div>
        <div>
          <span>Settled payments</span>
          <strong>{data?.settledCount ?? "–"}</strong>
        </div>
        <div>
          <span>Awaiting payment</span>
          <strong>{data ? (data.byStatus.AWAITING_PAYMENT ?? 0) : "–"}</strong>
        </div>
        <div>
          <span>Failed</span>
          <strong>{data ? (data.byStatus.FAILED ?? 0) : "–"}</strong>
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>Recent payments</h2>
          <Link to="payments">View all</Link>
        </div>
        {recent === null ? (
          <p className="muted">Loading…</p>
        ) : (
          <PaymentsTable rows={recent} empty />
        )}
      </section>
    </>
  );
}

// ---- Payments -----------------------------------------------------------------------------------

function PaymentsTable({
  rows,
  empty,
}: {
  rows: PaymentRow[];
  empty?: boolean;
}) {
  if (rows.length === 0) {
    return (
      <div className="empty">
        <h3>No payments yet</h3>
        <p>
          {empty
            ? "Payments appear here as soon as a customer starts checkout."
            : "Nothing matches this filter."}
        </p>
        {empty && (
          <Link to="/dashboard/keys" className="btn btn-sm">
            Get your keys
          </Link>
        )}
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Status</th>
            <th className="num">Amount</th>
            <th className="num">Customer paid</th>
            <th>Reference</th>
            <th>Customer</th>
            <th>Details</th>
            <th>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td>
                {new Date(p.createdAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </td>
              <td>
                <Status s={p.status} />
                {p.failureReason && (
                  <small className="err">{p.failureReason}</small>
                )}
              </td>
              <td className="num">{p.amountUsdg} USDG</td>
              <td className="num">
                {p.fiat ? money(p.fiat.amountMinor, p.fiat.currency) : "–"}
              </td>
              <td>{p.reference ?? <span className="muted">–</span>}</td>
              <td>{p.payerEmail ?? <span className="muted">–</span>}</td>
              <td>
                kkkkkkkkkkkkkkkkkkkkkkkkkkk
                {p.metadata && Object.keys(p.metadata).length > 0 ? (
                  <ul className="meta">
                    {Object.entries(p.metadata).map(([k, v]) => (
                      <li key={k}>
                        <small>{k}:</small> {String(v)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="muted">–</span>
                )}
              </td>
              <td>
                {p.txHash ? (
                  <a
                    href={`${EXPLORER_TX}${p.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shorten(p.txHash, 8, 6)}
                  </a>
                ) : (
                  <span className="muted">–</span>
                )}
                {p.payerAccount && (
                  <small title={p.payerAccount}>
                    from {shorten(p.payerAccount)}
                  </small>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Payments() {
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (reset: boolean, from?: string | null) => {
      const qs = new URLSearchParams({ limit: "25" });
      if (status) qs.set("status", status);
      if (!reset && from) qs.set("cursor", from);
      const r = await api<{
        payments: PaymentRow[];
        nextCursor: string | null;
      }>(`/payments?${qs}`);
      setRows((prev) =>
        reset || !prev ? r.payments : [...prev, ...r.payments],
      );
      setCursor(r.nextCursor);
    },
    [status],
  );

  useEffect(() => {
    setRows(null);
    load(true).catch(() => setRows([]));
  }, [load]);

  return (
    <section>
      <div className="section-head">
        <h2>Payments</h2>
        <label className="inline">
          <span className="sr">Filter by status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {(Object.keys(STATUS_LABEL) as PaymentStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <PaymentsTable rows={rows} empty={!status} />
      )}
      {cursor && (
        <button
          className="btn btn-quiet"
          disabled={loadingMore}
          onClick={async () => {
            setLoadingMore(true);
            try {
              await load(false, cursor);
            } finally {
              setLoadingMore(false);
            }
          }}
        >
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
    </section>
  );
}

// ---- API keys -----------------------------------------------------------------------------------

function Keys({
  merchant,
  onChange,
}: {
  merchant: Merchant;
  onChange: (m: Merchant) => void;
}) {
  const { copied, copy } = useCopy();
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRoll, setConfirmRoll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createSecret = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ secretKey: string; hint: string }>("/keys/secret", {
        method: "POST",
      });
      setFresh(r.secretKey);
      setConfirmRoll(false);
      onChange({ ...merchant, secretKeyHint: r.hint });
    } catch {
      setError("Couldn't create the key. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section>
        <h2>API keys</h2>
        <p className="muted">
          Use the secret key on your server and the publishable key in your
          checkout page.
        </p>

        <div className="key-row">
          <div>
            <h3>Publishable key</h3>
            <p className="muted">Safe to include in browser code.</p>
          </div>
          <div className="key-val">
            <code>{merchant.publishableKey}</code>
            <button
              className="btn btn-sm btn-quiet"
              onClick={() => copy("pk", merchant.publishableKey)}
            >
              {copied === "pk" ? "Copied" : "Copy"}
            </button>
          </div>
        </div>

        <div className="key-row">
          <div>
            <h3>Secret key</h3>
            <p className="muted">
              Keep it on your server. We show it once, so copy it when you
              create it.
            </p>
          </div>
          <div className="key-val">
            {fresh ? (
              <>
                <code>{fresh}</code>
                <button
                  className="btn btn-sm btn-quiet"
                  onClick={() => copy("sk", fresh)}
                >
                  {copied === "sk" ? "Copied" : "Copy"}
                </button>
              </>
            ) : merchant.secretKeyHint ? (
              <code>{merchant.secretKeyHint}</code>
            ) : (
              <span className="muted">No secret key yet</span>
            )}
          </div>
        </div>

        {fresh && (
          <p className="notice" role="status">
            Copy this key now. Once you leave this page you won't be able to see
            it again.
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        {!merchant.secretKeyHint ? (
          <button className="btn" disabled={busy} onClick={createSecret}>
            {busy ? "Creating…" : "Create secret key"}
          </button>
        ) : confirmRoll ? (
          <div className="confirm">
            <p>
              Rolling creates a new secret key and stops the current one working
              straight away. Update your server before you roll.
            </p>
            <button
              className="btn btn-danger"
              disabled={busy}
              onClick={createSecret}
            >
              {busy ? "Rolling…" : "Roll secret key"}
            </button>
            <button
              className="btn btn-quiet"
              onClick={() => setConfirmRoll(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            className="btn btn-quiet"
            onClick={() => setConfirmRoll(true)}
          >
            Roll secret key
          </button>
        )}
      </section>

      <section>
        <h2>Quick start</h2>
        <div className="code">
          <div className="code-title">Your checkout page</div>
          <pre>
            <code>{`import { Xavier } from "@xaviersdk/sdk";

const xavier = new Xavier({ publishableKey: "${merchant.publishableKey}" });
const result = await xavier.pay({ currency: "usdg", amount: "25.00" });`}</code>
          </pre>
        </div>
        <p className="muted">
          For production, create the payment on your server with{" "}
          <code>POST /v1/payments</code> and pass its id to{" "}
          <code>xavier.pay({"{ paymentId }"})</code>.
        </p>
      </section>
    </>
  );
}

// ---- Settings -----------------------------------------------------------------------------------

function Settings({
  merchant,
  onChange,
}: {
  merchant: Merchant;
  onChange: (m: Merchant) => void;
}) {
  const [name, setName] = useState(merchant.name);
  const [addr, setAddr] = useState(merchant.payoutAddress ?? "");
  const [clientAmounts, setClientAmounts] = useState(
    merchant.allowClientAmounts,
  );
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const addrOk = addr === "" || /^0x[0-9a-fA-F]{40}$/.test(addr);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!addrOk) return;
    setState("saving");
    setError(null);
    try {
      const m = await api<Merchant>("/me", {
        method: "PATCH",
        body: {
          name,
          allowClientAmounts: clientAmounts,
          ...(addr ? { payoutAddress: addr } : {}),
        },
      });
      onChange(m);
      setState("saved");
    } catch (err) {
      setState("idle");
      setError(
        err instanceof ApiError
          ? "Check the values and try again."
          : "Couldn't save. Try again.",
      );
    }
  };

  return (
    <section>
      <h2>Settings</h2>
      <form onSubmit={save} className="form">
        <label>
          <span>Business name</span>
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setState("idle");
            }}
            maxLength={80}
            required
          />
          <small>Shown to customers at checkout.</small>
        </label>
        <label>
          <span>Payout address</span>
          <input
            value={addr}
            onChange={(e) => {
              setAddr(e.target.value.trim());
              setState("idle");
            }}
            placeholder="0x…"
            spellCheck={false}
            aria-invalid={!addrOk}
            className="mono"
          />
          <small className={addrOk ? "" : "err"}>
            {addrOk
              ? "Your USDG is sent here on Arbitrum. Double-check it: on-chain payments can't be reversed."
              : "Enter a 42-character address starting with 0x."}
          </small>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={clientAmounts}
            onChange={(e) => {
              setClientAmounts(e.target.checked);
              setState("idle");
            }}
          />
          <span>
            Let the browser set payment amounts
            <small>
              Off is safer. With it on, anyone using your publishable key can
              create payments for any amount. Create payments from your server
              instead.
            </small>
          </span>
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button className="btn" disabled={state === "saving" || !addrOk}>
            {state === "saving" ? "Saving…" : "Save changes"}
          </button>
          {state === "saved" && (
            <span className="saved" role="status">
              Saved
            </span>
          )}
        </div>
      </form>
    </section>
  );
}

// ---- Shell --------------------------------------------------------------------------------------

export default function Dashboard() {
  const { merchant, setMerchant, logout } = useAuth();
  if (!merchant) return null;
  return (
    <div className="dash">
      <header className="dash-bar">
        <Link to="/" className="wordmark">
          Xavier
        </Link>
        <nav aria-label="Dashboard">
          <NavLink to="/dashboard" end>
            Overview
          </NavLink>
          <NavLink to="/dashboard/payments">Payments</NavLink>
          <NavLink to="/dashboard/keys">API keys</NavLink>
          <NavLink to="/dashboard/settings">Settings</NavLink>
        </nav>
        <div className="who">
          {merchant.picture && (
            <img
              src={merchant.picture}
              alt=""
              referrerPolicy="no-referrer"
              width={28}
              height={28}
            />
          )}
          <span title={merchant.email}>{merchant.name}</span>
          <button className="btn btn-sm btn-quiet" onClick={logout}>
            Log out
          </button>
        </div>
      </header>
      <main className="dash-main">
        <Routes>
          <Route index element={<Overview merchant={merchant} />} />
          <Route path="payments" element={<Payments />} />
          <Route
            path="keys"
            element={<Keys merchant={merchant} onChange={setMerchant} />}
          />
          <Route
            path="settings"
            element={<Settings merchant={merchant} onChange={setMerchant} />}
          />
        </Routes>
      </main>
    </div>
  );
}
