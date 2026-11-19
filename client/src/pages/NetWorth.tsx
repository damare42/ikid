import { useState } from "react";
import {
  Area, Bar, CartesianGrid, ComposedChart, Line,
  ResponsiveContainer, Tooltip, XAxis, YAxis, Legend,
} from "recharts";
import type { AssetDTO, AssetKind, NetWorthPoint, NetWorthSummary } from "@shared/types";
import { api } from "../lib/api";
import { useFetch } from "../hooks/useFetch";
import { fmtMoney, fmtMonth } from "../lib/format";
import { Badge, Card, EmptyState, ErrorNote, Modal, Spinner, StatCard } from "../components/ui";
import { legendLabel, useChartColors } from "../lib/chartColors";

const ASSET_KINDS: { value: AssetKind; label: string }[] = [
  { value: "cash", label: "💵 Cash / bank" },
  { value: "investment", label: "📈 Investment" },
  { value: "property", label: "🏠 Property" },
  { value: "vehicle", label: "🚗 Vehicle" },
  { value: "other", label: "💰 Other asset" },
];
/**
 * Investment account types, mirroring services/quarterCore.ts.
 *
 * The tax treatment is why these are separate accounts at all, and it is what
 * the retirement planner needs to know — which of these you can reach before
 * 59½ and at what cost is the whole bridge calculation.
 */
const ACCOUNT_TYPES = [
  { value: "401k", label: "401(k) / 403(b)" },
  { value: "rollover-ira", label: "Rollover IRA" },
  { value: "roth", label: "Roth IRA / Roth 401(k)" },
  { value: "hsa", label: "HSA" },
  { value: "rsu", label: "RSU / company stock" },
  { value: "brokerage", label: "Taxable brokerage" },
] as const;

/**
 * The most recent quarter that has finished, and the few before it.
 *
 * Mirrors lastClosedQuarter() in services/quarterCore.ts. A quarter you are
 * standing in has no closing balance yet, so it is never offered.
 */
function lastClosedQuarterKey(): string {
  const now = new Date();
  const q = Math.floor(now.getUTCMonth() / 3) + 1; // current quarter, 1-4
  return q === 1 ? `${now.getUTCFullYear() - 1}-Q4` : `${now.getUTCFullYear()}-Q${q - 1}`;
}

function recentClosedQuarters(count = 4): string[] {
  const out: string[] = [];
  let [y, q] = lastClosedQuarterKey().split("-Q").map(Number);
  for (let i = 0; i < count; i++) {
    out.push(`${y}-Q${q}`);
    if (q === 1) { q = 4; y -= 1; } else q -= 1;
  }
  return out;
}

const ACCOUNT_TYPE_LABEL: Record<string, string> =
  Object.fromEntries(ACCOUNT_TYPES.map((t) => [t.value, t.label]));

const LIABILITY_KINDS: { value: AssetKind; label: string }[] = [
  { value: "mortgage", label: "🏦 Mortgage" },
  { value: "loan", label: "📄 Loan" },
  { value: "credit", label: "💳 Credit card" },
];
const KIND_LABEL: Record<string, string> = Object.fromEntries(
  [...ASSET_KINDS, ...LIABILITY_KINDS].map((k) => [k.value, k.label.replace(/^\S+\s/, "")]),
);

export default function NetWorth() {
  const c = useChartColors();
  const { data: sum, loading, error, refresh } = useFetch<NetWorthSummary>("/api/networth/summary");
  const { data: hist, refresh: refreshHist } = useFetch<NetWorthPoint[]>("/api/networth/history?months=24");
  const [adding, setAdding] = useState<"asset" | "liability" | null>(null);
  const [editing, setEditing] = useState<AssetDTO | null>(null);
  const [updating, setUpdating] = useState<AssetDTO | null>(null);

  const refreshAll = () => { refresh(); refreshHist(); };

  if (loading && !sum) return <Spinner />;
  if (error) return <ErrorNote message={error} />;
  if (!sum) return null;

  const assets = sum.assets.filter((a) => !a.isLiability);
  const liabilities = sum.assets.filter((a) => a.isLiability);
  const prev = hist && hist.length >= 2 ? hist[hist.length - 2] : null;
  const change = prev ? sum.netWorth - prev.netWorth : null;

  async function remove(a: AssetDTO) {
    if (!confirm(`Delete "${a.name}" and its entire value history?`)) return;
    await api.delete(`/api/networth/assets/${a.id}`);
    refreshAll();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-extrabold tracking-tight">Net Worth</h1>
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => setAdding("liability")}>+ Liability</button>
          <button className="btn-primary" onClick={() => setAdding("asset")}>+ Asset</button>
        </div>
      </div>

      {sum.assets.length === 0 ? (
        <Card>
          <EmptyState
            icon="💎"
            title="Track what you own and what you owe"
            hint="Add your accounts, investments, property, and loans. Update values whenever you like — Ikid keeps the history and charts your net worth over time."
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Net worth"
              value={fmtMoney(sum.netWorth)}
              tone={sum.netWorth >= 0 ? "good" : "bad"}
              sub={change != null ? `${change >= 0 ? "+" : ""}${fmtMoney(change)} vs last month` : undefined}
            />
            <StatCard label="Assets" value={fmtMoney(sum.totalAssets)} sub={`${assets.length} item${assets.length === 1 ? "" : "s"}`} />
            <StatCard label="Liabilities" value={fmtMoney(sum.totalLiabilities)} sub={`${liabilities.length} item${liabilities.length === 1 ? "" : "s"}`} tone={sum.totalLiabilities > 0 ? "bad" : "default"} />
            <StatCard
              label="Debt ratio"
              value={sum.totalAssets > 0 ? `${Math.round((sum.totalLiabilities / sum.totalAssets) * 100)}%` : "—"}
              sub="liabilities ÷ assets"
            />
          </div>

          {hist && hist.length > 1 && (
            <Card title="Net worth over time">
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart data={hist}>
                  <defs>
                    <linearGradient id="nwFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={c.series[0]} stopOpacity={0.25} />
                      <stop offset="100%" stopColor={c.series[0]} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="month" tickFormatter={fmtMonth} fontSize={11} />
                  <YAxis fontSize={11} tickFormatter={(v) => fmtMoney(v)} width={80} />
                  <Tooltip formatter={(v: number) => fmtMoney(v)} labelFormatter={(m) => fmtMonth(String(m))} />
                  <Legend formatter={legendLabel} />
                  <Bar dataKey="assets" name="Assets" fill={c.in} fillOpacity={0.55} barSize={14} />
                  <Bar dataKey="liabilities" name="Liabilities" fill={c.out} fillOpacity={0.55} barSize={14} />
                  <Area type="monotone" dataKey="netWorth" name="Net worth" stroke="none" fill="url(#nwFill)" />
                  <Line type="monotone" dataKey="netWorth" name="Net worth" stroke={c.series[0]} strokeWidth={2.5} dot={false} legendType="none" />
                </ComposedChart>
              </ResponsiveContainer>
            </Card>
          )}

          <AssetTable
            title={`Assets — ${fmtMoney(sum.totalAssets)}`}
            items={assets}
            onUpdate={setUpdating}
            onEdit={setEditing}
            onDelete={remove}
          />
          <AssetTable
            title={`Liabilities — ${fmtMoney(sum.totalLiabilities)}`}
            items={liabilities}
            onUpdate={setUpdating}
            onEdit={setEditing}
            onDelete={remove}
          />
        </>
      )}

      {/* Below the asset tables: the balances are up there, the question of
          how much of them you actually saved is down here. */}
      <InvestmentQuarters />

      {(adding || editing) && (
        <AssetForm
          asset={editing}
          side={adding ?? (editing!.isLiability ? "liability" : "asset")}
          onClose={() => { setAdding(null); setEditing(null); }}
          onSaved={() => { setAdding(null); setEditing(null); refreshAll(); }}
        />
      )}
      {updating && (
        <SnapshotForm
          asset={updating}
          onClose={() => setUpdating(null)}
          onSaved={() => { setUpdating(null); refreshAll(); }}
        />
      )}
    </div>
  );
}

function ChangeChip({ a }: { a: AssetDTO }) {
  if (a.previousValue == null || a.previousValue === a.value) return null;
  const diff = a.value - a.previousValue;
  // For liabilities, a falling balance is good news.
  const good = a.isLiability ? diff < 0 : diff > 0;
  return (
    <span className={`text-xs tabular-nums ${good ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400"}`}>
      {diff > 0 ? "▲" : "▼"} {fmtMoney(Math.abs(diff))}
    </span>
  );
}

function AssetTable({ title, items, onUpdate, onEdit, onDelete }: {
  title: string;
  items: AssetDTO[];
  onUpdate: (a: AssetDTO) => void;
  onEdit: (a: AssetDTO) => void;
  onDelete: (a: AssetDTO) => void;
}) {
  if (items.length === 0) return null;
  return (
    <Card title={title}>
      <div className="overflow-x-auto">
        {/* Scrolls sideways rather than squashing. On a phone these columns are
            wider than the screen, and a table that drags the whole page into
            horizontal scrolling is the worse of the two failures. */}
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left dark:border-slate-800">
              <th className="th">Name</th>
              <th className="th">Type</th>
              <th className="th text-right">Value</th>
              <th className="th text-right">Change</th>
              <th className="th">Details</th>
              <th className="th">Updated</th>
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((a) => (
              <tr key={a.id}>
                <td className="td font-medium">{a.icon} {a.name}</td>
                <td className="td text-slate-500">{KIND_LABEL[a.kind] ?? a.kind}</td>
                <td className="td text-right font-semibold tabular-nums">{fmtMoney(a.value)}</td>
                <td className="td text-right"><ChangeChip a={a} /></td>
                <td className="td text-xs text-slate-500">
                  {a.units != null && a.unitPrice != null && (
                    <span>{a.units} × {fmtMoney(a.unitPrice)}</span>
                  )}
                  {a.payoff && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                      title={`Total interest remaining: ${fmtMoney(a.payoff.totalInterest)}`}>
                      paid off {fmtMonth(a.payoff.payoffDate)} · {a.payoff.months} mo
                    </span>
                  )}
                  {a.isLiability && !a.payoff && a.ratePct != null && a.monthlyPayment != null && (
                    <span className="text-rose-500 dark:text-rose-400" title="Payment doesn't cover monthly interest">
                      payment too low
                    </span>
                  )}
                </td>
                <td className="td text-xs text-slate-400">{a.updatedAt}</td>
                <td className="td text-right whitespace-nowrap">
                  <button className="btn-ghost !px-2 !py-0.5 text-xs" onClick={() => onUpdate(a)}>Update value</button>
                  <button className="btn-ghost !px-2 !py-0.5 text-xs" onClick={() => onEdit(a)}>Edit</button>
                  <button className="btn-ghost !px-2 !py-0.5 text-xs" onClick={() => onDelete(a)}>✕</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function SnapshotForm({ asset, onClose, onSaved }: {
  asset: AssetDTO; onClose: () => void; onSaved: () => void;
}) {
  const [value, setValue] = useState(String(asset.value));
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const [units, setUnits] = useState(asset.units != null ? String(asset.units) : "");
  const [unitPrice, setUnitPrice] = useState(asset.unitPrice != null ? String(asset.unitPrice) : "");
  const hasUnits = asset.units != null && asset.unitPrice != null;

  async function save() {
    setError(null);
    try {
      if (hasUnits) {
        const u = Number(units) || 0;
        const p = Number(unitPrice) || 0;
        await api.patch(`/api/networth/assets/${asset.id}`, { units: u || null, unitPrice: p || null });
        await api.post(`/api/networth/assets/${asset.id}/snapshot`, { value: Math.round(u * p * 100) / 100, date });
      } else {
        await api.post(`/api/networth/assets/${asset.id}/snapshot`, { value: Number(value) || 0, date });
      }
      onSaved();
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <Modal title={`Update ${asset.icon} ${asset.name}`} onClose={onClose}>
      <div className="space-y-3">
        {error && <ErrorNote message={error} />}
        {hasUnits ? (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Units / shares</label>
              <input type="number" step="any" className="input w-full" value={units} onChange={(e) => setUnits(e.target.value)} />
            </div>
            <div>
              <label className="label">Price per unit ($)</label>
              <input type="number" step="any" className="input w-full" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
            </div>
            <div className="col-span-2 text-sm text-slate-500">
              New value: <b className="tabular-nums">{fmtMoney((Number(units) || 0) * (Number(unitPrice) || 0))}</b>
            </div>
          </div>
        ) : (
          <div>
            <label className="label">{asset.isLiability ? "Current balance owed ($)" : "Current value ($)"}</label>
            <input type="number" step="any" className="input w-full" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
        )}
        <div>
          <label className="label">As of date</label>
          <input type="date" className="input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          <div className="mt-1 text-xs text-slate-400">Back-date to fill in history. One value per day — same-day updates replace.</div>
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  );
}

function AssetForm({ asset, side, onClose, onSaved }: {
  asset: AssetDTO | null;
  side: "asset" | "liability";
  onClose: () => void;
  onSaved: () => void;
}) {
  const kinds = side === "liability" ? LIABILITY_KINDS : ASSET_KINDS;
  const [name, setName] = useState(asset?.name ?? "");
  const [kind, setKind] = useState<AssetKind>(asset?.kind ?? kinds[0].value);
  const [value, setValue] = useState(asset ? String(asset.value) : "");
  const [icon, setIcon] = useState(asset?.icon ?? "");
  const [units, setUnits] = useState(asset?.units != null ? String(asset.units) : "");
  const [unitPrice, setUnitPrice] = useState(asset?.unitPrice != null ? String(asset.unitPrice) : "");
  const [accountType, setAccountType] = useState(asset?.accountType ?? "");
  // The opening quarter, captured while adding the account. Recording where it
  // started and where it ended is the whole point of tracking an investment
  // quarterly, and asking for it here means a new account arrives with a
  // history instead of a single number and a prompt to come back later.
  const [quarter, setQuarter] = useState(lastClosedQuarterKey());
  const [beginning, setBeginning] = useState("");
  const [contributed, setContributed] = useState("");
  const [unvested, setUnvested] = useState("");
  const [ratePct, setRatePct] = useState(asset?.ratePct != null ? String(asset.ratePct) : "");
  const [monthlyPayment, setMonthlyPayment] = useState(asset?.monthlyPayment != null ? String(asset.monthlyPayment) : "");
  const [notes, setNotes] = useState(asset?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const isLiability = side === "liability";
  const showUnits = kind === "investment";
  const showLoan = isLiability;
  const unitsValue = (Number(units) || 0) * (Number(unitPrice) || 0);
  const closingValue = unitsValue > 0 ? unitsValue : Number(value) || 0;
  // Only RSU grants have a vesting schedule; asking anyone else is noise.
  const isRsu = accountType === "rsu";
  const openingGrowth = closingValue - (Number(beginning) || 0) - (Number(contributed) || 0);

  async function save() {
    setError(null);
    const body: any = {
      name: name.trim(),
      kind,
      icon: icon.trim() || undefined,
      units: showUnits && Number(units) > 0 ? Number(units) : null,
      unitPrice: showUnits && Number(unitPrice) >= 0 && units ? Number(unitPrice) : null,
      accountType: showUnits && accountType ? accountType : null,
      ratePct: showLoan && ratePct !== "" ? Number(ratePct) : null,
      monthlyPayment: showLoan && monthlyPayment !== "" ? Number(monthlyPayment) : null,
      notes: notes.trim() || null,
    };
    try {
      if (asset) {
        await api.patch(`/api/networth/assets/${asset.id}`, body);
      } else {
        body.value = showUnits ? Math.round(closingValue * 100) / 100 : Number(value) || 0;
        const created = await api.post<AssetDTO>("/api/networth/assets", body);
        // Seed the opening quarter when there is one to seed. Two calls rather
        // than one fatter create endpoint: both paths are already tested, and
        // an asset that exists without its first quarter is recoverable — the
        // Investments card will simply ask for it.
        // closingValue, not `value`: a holding entered as units × price
        // leaves the balance box empty, and gating on it would silently skip
        // the quarter for exactly those accounts.
        if (showUnits && closingValue > 0) {
          await api.post(`/api/networth/assets/${created.id}/quarters`, {
            quarter,
            beginning: Number(beginning) || 0,
            contributed: Number(contributed) || 0,
            closing: closingValue,
            unvested: isRsu && unvested !== "" ? Number(unvested) || 0 : null,
          });
        }
      }
      onSaved();
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <Modal title={asset ? `Edit ${asset.name}` : isLiability ? "New liability" : "New asset"} onClose={onClose}>
      <div className="space-y-3">
        {error && <ErrorNote message={error} />}
        <div className="grid grid-cols-4 gap-2">
          <div>
            <label className="label">Icon</label>
            <input className="input w-full" value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="auto" />
          </div>
          <div className="col-span-3">
            <label className="label">Name</label>
            <input className="input w-full" autoFocus value={name} onChange={(e) => setName(e.target.value)}
              placeholder={isLiability ? "Home mortgage" : "Brokerage account"} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">Type</label>
            <select className="input w-full" value={kind} onChange={(e) => setKind(e.target.value as AssetKind)}>
              {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </div>
          {/* Investments get their balances in the quarter block below, where
              the opening figure sits beside the closing one. Everything else
              has a single current value and asks for it here. */}
          {!asset && !showUnits && (
            <div>
              <label className="label">{isLiability ? "Balance owed ($)" : "Current value ($)"}</label>
              <input type="number" step="any" className="input w-full" value={value} onChange={(e) => setValue(e.target.value)} />
            </div>
          )}
        </div>

        {showUnits && (
          <div>
            <label className="label">Account type</label>
            <select className="input w-full" value={accountType} onChange={(e) => setAccountType(e.target.value)}>
              <option value="">— Not set —</option>
              {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
            {/* Says what the tag is *for*. A type picker with no stated
                consequence reads as filing admin and gets left on "Not set",
                and then the planner has nothing to work from. */}
            <div className="mt-1 text-xs text-slate-400">
              Sets the tax treatment: used for quarterly contribution-vs-growth, and to fill in
              the Retirement planner's balances.
            </div>
          </div>
        )}

        {showUnits && !asset && (
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                Opening quarter
              </span>
              <select
                className="input !py-0.5 ml-auto !w-auto text-xs"
                value={quarter}
                aria-label="Which quarter"
                onChange={(e) => setQuarter(e.target.value)}
              >
                {recentClosedQuarters().map((q) => <option key={q} value={q}>{q}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <label className="label">Beginning balance ($)</label>
                <input type="number" step="any" className="input w-full" value={beginning} onChange={(e) => setBeginning(e.target.value)} />
              </div>
              <div>
                <label className="label">Contributed ($)</label>
                <input type="number" step="any" className="input w-full" value={contributed} onChange={(e) => setContributed(e.target.value)} />
              </div>
              <div>
                <label className="label">{isRsu ? "Vested at end ($)" : "Ending balance ($)"}</label>
                <input
                  type="number" step="any" className="input w-full"
                  value={unitsValue > 0 ? String(unitsValue) : value}
                  disabled={unitsValue > 0}
                  onChange={(e) => setValue(e.target.value)}
                />
              </div>
            </div>

            {/* Unvested is recorded but never added in. A grant you have not
                vested is conditional on still being there when it does — the
                balances above are what is actually yours. */}
            {isRsu && (
              <div className="mt-2">
                <label className="label">Still unvested ($)</label>
                <input type="number" step="any" className="input w-full" value={unvested}
                  onChange={(e) => setUnvested(e.target.value)} />
                <div className="mt-1 text-xs text-slate-400">
                  Tracked and shown separately — not counted in net worth, and not used by the
                  Retirement planner. It isn't yours until it vests.
                </div>
              </div>
            )}
            {/* The answer the three boxes exist to produce, shown as they are
                filled in — otherwise "Contributed" reads as paperwork. */}
            {closingValue > 0 && (
              <div className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                The market {openingGrowth >= 0 ? "added" : "took"}{" "}
                <b className={openingGrowth < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}>
                  {fmtMoney(Math.abs(openingGrowth))}
                </b>{" "}
                over {quarter}.
              </div>
            )}
            {unitsValue > 0 && (
              <div className="mt-1 text-xs text-slate-400">Ending balance comes from units × price below.</div>
            )}
          </div>
        )}

        {showUnits && (
          <div className="grid grid-cols-2 gap-2">
            <div className="col-span-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              Optional detail
            </div>
            <div>
              <label className="label">Units / shares</label>
              <input type="number" step="any" className="input w-full" value={units} onChange={(e) => setUnits(e.target.value)} />
            </div>
            <div>
              <label className="label">Price per unit ($)</label>
              <input type="number" step="any" className="input w-full" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
            </div>
            <div className="col-span-2 text-xs text-slate-400">
              Only for a holding you track by share count. A 401(k) statement gives you a balance,
              not a number of shares — leave these blank and the balances above are enough.
            </div>
          </div>
        )}

        {showLoan && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Interest rate % (optional)</label>
              <input type="number" step="any" className="input w-full" value={ratePct} onChange={(e) => setRatePct(e.target.value)} placeholder="6.5" />
            </div>
            <div>
              <label className="label">Monthly payment ($)</label>
              <input type="number" step="any" className="input w-full" value={monthlyPayment} onChange={(e) => setMonthlyPayment(e.target.value)} placeholder="2022" />
            </div>
            <div className="col-span-2 text-xs text-slate-400">
              With rate + payment, Ikid shows the projected payoff date and remaining interest.
            </div>
          </div>
        )}

        <div>
          <label className="label">Notes (optional)</label>
          <input className="input w-full" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={!name.trim()}>
            {asset ? "Save changes" : "Add"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Quarterly investment tracking
// ---------------------------------------------------------------------------

interface QuarterRow {
  quarter: string;
  beginning: number;
  contributed: number;
  closing: number;
  /** RSU accounts: value still unvested. Never part of `closing`. */
  unvested?: number;
  /** How much became yours this quarter. Null when it can't be worked out. */
  vested: number | null;
  growth: number;
  returnPct: number | null;
}
interface AccountQuarters {
  assetId: number;
  name: string;
  accountType: string | null;
  quarters: QuarterRow[];
  totals: { contributed: number; growth: number; balance: number; contributedShare: number | null; unvested: number };
  missing: string[];
}

/**
 * Investments, by quarter.
 *
 * The column that justifies the whole feature is **Growth**. A balance going
 * from 94,000 to 102,400 looks like an 8,400 gain and is a 2,400 gain on top of
 * 6,000 you contributed — and a net-worth screen that doesn't separate the two
 * flatters you in exactly the same direction every quarter of a rising market.
 *
 * Quarterly because these numbers come off a statement you have to go and
 * fetch. Asking monthly gets stale entries or invented ones.
 */
function InvestmentQuarters() {
  const { data, loading, error, refresh } = useFetch<AccountQuarters[]>("/api/networth/investments");
  const [entering, setEntering] = useState<{ account: AccountQuarters; quarter: string } | null>(null);

  if (loading) return <Card title="📈 Investments by quarter"><Spinner /></Card>;
  if (error) return <Card title="📈 Investments by quarter"><ErrorNote message={error} /></Card>;

  const accounts = data ?? [];
  if (accounts.length === 0) {
    return (
      <Card title="📈 Investments by quarter">
        <EmptyState
          icon="📈"
          title="No investment accounts yet"
          hint="Add an asset with type Investment, tag it with an account type, and you can record each quarter's contributions and balance here."
        />
      </Card>
    );
  }

  const due = accounts.filter((a) => a.missing.length > 0);

  return (
    <>
      {/* The nudge, and only when a quarter has actually closed. Nothing
          appears in between, which is the point of tracking quarterly. */}
      {due.length > 0 && (
        <Card className="!border-amber-300 !bg-amber-50 dark:!border-amber-800 dark:!bg-amber-950/40">
          <div className="text-sm">
            <b>A quarter has closed.</b>{" "}
            {due.length === 1
              ? <>{due[0].name} is waiting for {due[0].missing.join(", ")}.</>
              : <>{due.length} accounts are waiting for an update.</>}
            <div className="mt-1 text-xs text-amber-800 dark:text-amber-200">
              You'll need the closing balance and what you contributed — both are on the statement.
            </div>
          </div>
        </Card>
      )}

      <Card title="📈 Investments by quarter">
        <div className="space-y-5">
          {accounts.map((a) => (
            <div key={a.assetId}>
              <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-semibold">{a.name}</span>
                {a.accountType
                  ? <Badge>{ACCOUNT_TYPE_LABEL[a.accountType] ?? a.accountType}</Badge>
                  : <span className="text-xs text-amber-600">untagged — not counted in the planner</span>}
                <span className="ml-auto flex gap-2">
                  {a.missing.map((q) => (
                    <button key={q} className="btn-ghost !py-0.5 text-xs"
                      onClick={() => setEntering({ account: a, quarter: q })}>
                      + {q}
                    </button>
                  ))}
                </span>
              </div>

              {a.quarters.length === 0 ? (
                <p className="text-sm text-slate-500">No quarters recorded yet.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800">
                          <th className="th">Quarter</th>
                          <th className="th text-right">Started at</th>
                          <th className="th text-right">You put in</th>
                          <th className="th text-right">Growth</th>
                          <th className="th text-right">Ended at</th>
                          <th className="th text-right">Return</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {[...a.quarters].reverse().map((q) => (
                          <tr key={q.quarter}>
                            <td className="td whitespace-nowrap">{q.quarter}</td>
                            <td className="td text-right tabular-nums">{fmtMoney(q.beginning)}</td>
                            <td className="td text-right tabular-nums">{fmtMoney(q.contributed)}</td>
                            {/* Growth is the one number here that can be
                                negative and mean something, so it is the one
                                that gets a colour — and a sign, never colour
                                alone. */}
                            <td className={`td text-right tabular-nums ${q.growth < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                              {q.growth >= 0 ? "+" : "−"}{fmtMoney(Math.abs(q.growth))}
                            </td>
                            <td className="td text-right font-semibold tabular-nums">{fmtMoney(q.closing)}</td>
                            <td className="td text-right tabular-nums text-slate-500">
                              {q.returnPct == null ? "—" : `${q.returnPct > 0 ? "+" : ""}${q.returnPct}%`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {fmtMoney(a.totals.balance)} total — {fmtMoney(a.totals.contributed)} of it you put in,{" "}
                    {a.totals.growth >= 0 ? "" : "−"}{fmtMoney(Math.abs(a.totals.growth))} from the market
                    {a.totals.contributedShare != null &&
                      <> ({Math.round(a.totals.contributedShare * 100)}% your own money)</>}.
                    {/* "plus", not part of the total. The wording is the
                        whole point: this is a promise, not a balance. */}
                    {a.totals.unvested > 0 && (
                      <> Plus <b>{fmtMoney(a.totals.unvested)}</b> unvested, not counted above.</>
                    )}
                  </p>
                </>
              )}
            </div>
          ))}
        </div>
      </Card>

      {entering && (
        <QuarterForm
          account={entering.account}
          quarter={entering.quarter}
          onClose={() => setEntering(null)}
          onSaved={() => { setEntering(null); refresh(); }}
        />
      )}
    </>
  );
}

function QuarterForm({ account, quarter, onClose, onSaved }: {
  account: AccountQuarters;
  quarter: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  // The opening balance is the previous quarter's close — the same moment, so
  // it is shown rather than asked for. Only the very first quarter of an
  // account has nothing to carry forward.
  const prior = account.quarters.at(-1);
  const [beginning, setBeginning] = useState(prior ? String(prior.closing) : "");
  const [contributed, setContributed] = useState("");
  const [closing, setClosing] = useState("");
  // Carried forward as a starting point: unvested usually shrinks gradually,
  // so last quarter's figure is a better default than an empty box.
  const [unvested, setUnvested] = useState(prior?.unvested != null ? String(prior.unvested) : "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isRsu = account.accountType === "rsu";

  const growth =
    (Number(closing) || 0) - (Number(beginning) || 0) - (Number(contributed) || 0);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api.post(`/api/networth/assets/${account.assetId}/quarters`, {
        quarter,
        beginning: prior ? undefined : Number(beginning) || 0,
        contributed: Number(contributed) || 0,
        closing: Number(closing) || 0,
        unvested: isRsu && unvested !== "" ? Number(unvested) || 0 : null,
      });
      onSaved();
    } catch (e: any) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`${account.name} — ${quarter}`} onClose={onClose}>
      <div className="space-y-3">
        {error && <ErrorNote message={error} />}
        <div>
          <label className="label">Balance at the start</label>
          <input type="number" step="any" className="input w-full" value={beginning}
            disabled={Boolean(prior)}
            onChange={(e) => setBeginning(e.target.value)} />
          {prior && (
            <div className="mt-1 text-xs text-slate-400">
              Carried forward from {prior.quarter}'s closing balance — the same moment, so it isn't
              asked twice.
            </div>
          )}
        </div>
        <div>
          <label className="label">What you contributed</label>
          <input type="number" step="any" className="input w-full" autoFocus value={contributed}
            onChange={(e) => setContributed(e.target.value)} placeholder="0" />
          <div className="mt-1 text-xs text-slate-400">
            Everything that went in: your deferrals and any employer match. Negative for a withdrawal.
          </div>
        </div>
        <div>
          <label className="label">{isRsu ? "Vested at the end" : "Balance at the end"}</label>
          <input type="number" step="any" className="input w-full" value={closing}
            onChange={(e) => setClosing(e.target.value)} />
        </div>

        {isRsu && (
          <div>
            <label className="label">Still unvested</label>
            <input type="number" step="any" className="input w-full" value={unvested}
              onChange={(e) => setUnvested(e.target.value)} />
            <div className="mt-1 text-xs text-slate-400">
              Shown separately, never added to your net worth — it isn't yours until it vests.
            </div>
          </div>
        )}

        {/* Shown live, because it is the answer the three inputs exist to
            produce and seeing it move is what makes the contribution box feel
            worth filling in. */}
        {closing !== "" && (
          <div className="rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">
            The market {growth >= 0 ? "added" : "took"}{" "}
            <b className={growth < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}>
              {fmtMoney(Math.abs(growth))}
            </b>{" "}
            this quarter.
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={saving || closing === ""}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
