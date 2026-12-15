import Link from "next/link";
import { redirect } from "next/navigation";
import { requireScope } from "@/lib/tenant";
import { canSeeAnyCharges } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import { isSuperAdmin } from "@/lib/roles";
import { loadPricedShifts, groupTotals } from "@/lib/salesData";
import { TrendChart } from "./TrendChart";
import { aud, emptyTotals, addMargin, type MarginTotals } from "@/lib/billing";
import {
  autoBuckets,
  bucketsFor,
  parsePeriod,
  parseRange,
  periodLabel,
  rangeFor,
  rangeLabel,
  type PeriodKind,
} from "@/lib/period";

export const dynamic = "force-dynamic";

/**
 * Sales & Profit — super admin only.
 *
 * Revenue is what participants were charged for delivered support; cost is
 * what it took to deliver (wages + superannuation + mileage). The gap is the
 * real margin.
 */
export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{
    period?: string;
    offset?: string;
    client?: string;
    branch?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const { tenant, session, scope } = await requireScope();
  // Super admins, or a branch-restricted account with a Finances tick.
  if (!canSeeAnyCharges(scope, session.role)) redirect("/dashboard");
  // Which branches' money they may see (their Finances ticks).
  const allowed = scope.all ? null : scope.finance;

  const sp = await searchParams;
  const period: PeriodKind = parsePeriod(sp.period);
  const offset = Math.max(0, Math.min(24, Number(sp.offset ?? 0) || 0));
  const clientId = sp.client || undefined;
  // A branch they can't see is ignored rather than trusted from the URL.
  const branchId =
    sp.branch && (!allowed || allowed.includes(sp.branch)) ? sp.branch : undefined;

  // A typed from/to wins over the week/month/year presets.
  const custom = parseRange(sp.from, sp.to);
  const { from, to } = custom ?? rangeFor(period, offset);

  const [{ shifts, totals }, clients, branches] = await Promise.all([
    loadPricedShifts({ tenantId: tenant.id, from, to, clientId, branchId, branchIds: allowed }),
    prisma.client.findMany({
      where: { tenantId: tenant.id, ...(allowed ? { branchId: { in: allowed } } : {}) },
      select: { id: true, firstName: true, lastName: true },
      orderBy: { firstName: "asc" },
    }),
    prisma.branch.findMany({
      where: { tenantId: tenant.id, ...(allowed ? { id: { in: allowed } } : {}) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const superPct = Math.round(tenant.superRate * 100);

  // ── chart buckets ──
  const bucketDefs = custom
    ? autoBuckets(from, to)
    : bucketsFor(period, from, to);
  const buckets = bucketDefs.map((b) => {
    let t = emptyTotals();
    for (const s of shifts) {
      if (s.start >= b.from && s.start <= b.to) t = addMargin(t, s.margin);
    }
    return { ...b, totals: t };
  });
  const peak = Math.max(1, ...buckets.map((b) => Math.max(b.totals.revenue, b.totals.cost)));

  // ── breakdowns ──
  const byClient = [...groupTotals(shifts, (s) => s.clientName)].sort(
    (a, b) => b[1].profit - a[1].profit,
  );
  const byWorker = [...groupTotals(shifts, (s) => s.staffName)].sort(
    (a, b) => b[1].cost - a[1].cost,
  );

  const unratedCount = shifts.filter((s) => s.unrated).length;

  const qs = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    // Choosing a preset clears any custom range, and vice versa.
    const usingCustom = over.custom === "keep" && custom;
    if (usingCustom) {
      p.set("from", sp.from!);
      p.set("to", sp.to!);
    } else {
      p.set("period", String(over.period ?? period));
      if ((over.offset ?? offset) !== 0)
        p.set("offset", String(over.offset ?? offset));
    }
    const c = over.client === "" ? undefined : (over.client ?? clientId);
    if (c) p.set("client", String(c));
    const b = over.branch === "" ? undefined : (over.branch ?? branchId);
    if (b) p.set("branch", String(b));
    return `?${p.toString()}`;
  };

  const Kpi = ({
    label,
    value,
    sub,
    tone,
  }: {
    label: string;
    value: string;
    sub?: string;
    tone?: "revenue" | "cost" | "profit";
  }) => {
    const dark = tone === "profit";
    const tile =
      tone === "profit"
        ? "border-[#003146] bg-[#003146] text-white"
        : tone === "revenue"
          ? "bg-[#eaf2ff] border-[#d4e5ff]"
          : tone === "cost"
            ? "bg-[#fff4e0] border-[#f6e4bd]"
            : "bg-[#f0edff] border-[#ddd5f7]";
    return (
      <div
        className={`rounded-[22px] border p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)] ${tile}`}
      >
        <div
          className={`text-xs font-semibold uppercase tracking-wide ${
            dark ? "text-white/70" : "text-[var(--text-muted)]"
          }`}
        >
          {label}
        </div>
        <div
          className={`mt-1 font-display text-4xl font-extrabold tabular-nums leading-tight ${
            dark
              ? "text-[#f0b429]"
              : tone === "cost"
                ? "text-orange-600"
                : "text-[var(--text-primary)]"
          }`}
        >
          {value}
        </div>
        {sub && (
          <div
            className={`mt-1 text-xs ${
              dark ? "text-white/70" : "text-[var(--text-secondary)]"
            }`}
          >
            {sub}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-6xl p-6 lg:p-8">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Sales &amp; Profit
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            {custom ? rangeLabel(from, to) : periodLabel(period, from, to)} ·
            cost includes {superPct}% super
          </p>
        </div>
        <a
          href={`/sales-doc${qs({ custom: "keep" })}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]"
        >
          <span className="material-symbols-rounded text-[18px]">picture_as_pdf</span>
          Download PDF
        </a>
      </header>

      {/* Filters */}
      <div className="mb-5 space-y-3">
        {/* Presets + step back/forward */}
        <div className="flex flex-wrap items-center gap-2">
          {(["week", "month", "year"] as PeriodKind[]).map((p) => (
            <Link
              key={p}
              href={qs({ period: p, offset: 0 })}
              className={`rounded-full px-4 py-2 text-sm transition ${
                !custom && period === p
                  ? "bg-[#003146] font-bold text-white"
                  : "border border-[var(--border)] bg-white font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
              }`}
            >
              {p === "week" ? "Weekly" : p === "month" ? "Monthly" : "Yearly"}
            </Link>
          ))}

          {!custom && (
            <>
              <span className="mx-1 h-5 w-px bg-[var(--border)]" />
              <Link
                href={qs({ offset: offset + 1 })}
                className="rounded-full border border-[var(--border)] bg-white px-4 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
              >
                ← Previous
              </Link>
              {offset > 0 && (
                <Link
                  href={qs({ offset: offset - 1 })}
                  className="rounded-full border border-[var(--border)] bg-white px-4 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
                >
                  Next →
                </Link>
              )}
            </>
          )}

          {custom && (
            <>
              <span className="rounded-full bg-[#003146] px-4 py-2 text-sm font-bold text-white">
                {rangeLabel(from, to)}
              </span>
              <Link
                href={qs({ period: "month", offset: 0 })}
                className="rounded-full border border-[var(--border)] bg-white px-4 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
              >
                Clear dates
              </Link>
            </>
          )}
        </div>

        {/* Custom range + participant + branch */}
        <form
          method="get"
          className="flex flex-wrap items-end gap-2 rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
        >
          <label className="text-xs font-semibold text-[var(--text-secondary)]">
            From
            <input
              type="date"
              name="from"
              defaultValue={sp.from ?? ""}
              className="mt-1 block rounded-2xl border border-[var(--border)] px-3 py-2 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--text-secondary)]">
            To
            <input
              type="date"
              name="to"
              defaultValue={sp.to ?? ""}
              className="mt-1 block rounded-2xl border border-[var(--border)] px-3 py-2 text-sm"
            />
          </label>

          <label className="text-xs font-semibold text-[var(--text-secondary)]">
            Participant
            <select
              name="client"
              defaultValue={clientId ?? ""}
              className="mt-1 block rounded-2xl border border-[var(--border)] px-3 py-2 text-sm"
            >
              <option value="">All participants</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.firstName} {c.lastName}
                </option>
              ))}
            </select>
          </label>

          {branches.length > 0 && (
            <label className="text-xs font-semibold text-[var(--text-secondary)]">
              Branch
              <select
                name="branch"
                defaultValue={branchId ?? ""}
                className="mt-1 block rounded-2xl border border-[var(--border)] px-3 py-2 text-sm"
              >
                <option value="">All branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Keep the preset when only the participant/branch changes. */}
          {!custom && <input type="hidden" name="period" value={period} />}
          {!custom && offset > 0 && (
            <input type="hidden" name="offset" value={offset} />
          )}

          <button className="rounded-2xl bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white">
            Apply
          </button>
        </form>
      </div>

      {/* KPIs */}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Income"
          value={aud(totals.revenue)}
          sub={
            totals.mileageRevenue > 0
              ? `support ${aud(totals.supportRevenue)} + mileage ${aud(totals.mileageRevenue)}`
              : `${totals.shifts} shifts · ${totals.hours.toFixed(0)}h`
          }
          tone="revenue"
        />
        <Kpi
          label="Cost"
          value={aud(totals.cost)}
          sub={`wages ${aud(totals.wages)} + super ${aud(totals.super)}${
            totals.mileageCost > 0 ? ` + mileage ${aud(totals.mileageCost)}` : ""
          }`}
          tone="cost"
        />
        <Kpi
          label="Profit"
          value={aud(totals.profit)}
          sub={
            totals.marginPct != null
              ? `${totals.marginPct.toFixed(1)}% margin`
              : "no income recorded"
          }
          tone="profit"
        />
        <Kpi
          label="Average per hour"
          value={
            totals.hours > 0 ? aud(totals.profit / totals.hours) : "—"
          }
          sub="profit per support hour"
        />
      </div>

      {unratedCount > 0 && (
        <p className="mb-6 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <strong>{unratedCount}</strong> shift{unratedCount === 1 ? "" : "s"} had
          no charge rate, so they count as $0 income and drag the profit down.
          Set rates in{" "}
          <Link href="/settings" className="font-semibold underline">
            Settings → Charge rates
          </Link>
          .
        </p>
      )}

      {/* Trend */}
      <section className="mb-6 rounded-[22px] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2.5 font-bold text-[var(--text-primary)]">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e9f9f0]">
              <span className="material-symbols-rounded text-[20px] text-[#16a34a]">
                trending_up
              </span>
            </span>
            Income vs cost
          </h2>
          <div className="flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[var(--brand)]" />
              Income
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-orange-400" />
              Cost
            </span>
          </div>
        </div>

        <TrendChart
          bars={buckets.map((b) => ({
            key: b.key,
            label: b.label,
            // The tooltip needs a label that stands on its own: "S" means
            // nothing once it is out of the row.
            fullLabel: `${b.label} · ${new Intl.DateTimeFormat("en-AU", {
              day: "numeric",
              month: "short",
            }).format(b.from)} to ${new Intl.DateTimeFormat("en-AU", {
              day: "numeric",
              month: "short",
            }).format(b.to)}`,
            revenue: b.totals.revenue,
            cost: b.totals.cost,
            profit: b.totals.profit,
            marginPct: b.totals.marginPct,
            hours: b.totals.hours,
            shifts: b.totals.shifts,
          }))}
        />

      </section>

      {/* Breakdowns */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Breakdown
          title="Profit by participant"
          icon="groups"
          iconChip="bg-[#f0edff] text-[#7c3aed]"
          rows={byClient}
          metric={(t) => t.profit}
          format={(t) => aud(t.profit)}
          sub={(t) =>
            t.marginPct != null ? `${t.marginPct.toFixed(0)}% margin` : "—"
          }
        />
        <Breakdown
          title="Cost by worker"
          icon="badge"
          iconChip="bg-[#fff4e0] text-orange-600"
          rows={byWorker}
          metric={(t) => t.cost}
          format={(t) => aud(t.cost)}
          sub={(t) => `${t.hours.toFixed(1)}h · ${t.shifts} shifts`}
          bar="bg-orange-400"
        />
      </div>

      {shifts.length === 0 && (
        <p className="mt-6 rounded-[20px] border border-[var(--border)] bg-white p-10 text-center text-sm text-[var(--text-secondary)]">
          No completed shifts in this period.
        </p>
      )}
    </div>
  );
}

function Breakdown({
  title,
  icon,
  iconChip = "bg-[#eaf2ff] text-[#2563a8]",
  rows,
  metric,
  format,
  sub,
  bar = "bg-[var(--brand)]",
}: {
  title: string;
  icon?: string;
  iconChip?: string;
  rows: [string, MarginTotals][];
  metric: (t: MarginTotals) => number;
  format: (t: MarginTotals) => string;
  sub: (t: MarginTotals) => string;
  bar?: string;
}) {
  const peak = Math.max(1, ...rows.map(([, t]) => Math.abs(metric(t))));

  return (
    <section className="rounded-[22px] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
      <h2 className="mb-4 flex items-center gap-2.5 font-bold text-[var(--text-primary)]">
        {icon && (
          <span className={`flex h-9 w-9 items-center justify-center rounded-full ${iconChip}`}>
            <span className="material-symbols-rounded text-[20px]">{icon}</span>
          </span>
        )}
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">Nothing yet.</p>
      ) : (
        <div className="space-y-3">
          {rows.slice(0, 8).map(([name, t]) => {
            const value = metric(t);
            const pct = Math.round((Math.abs(value) / peak) * 100);
            return (
              <div key={name}>
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                    {name}
                  </span>
                  <span className="shrink-0 text-sm font-bold text-[var(--text-primary)]">
                    {format(t)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--background)]">
                  <div
                    className={`h-full rounded-full ${value < 0 ? "bg-red-400" : bar}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  {sub(t)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
