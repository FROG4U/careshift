import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { effectiveRates } from "@/lib/rates";
import { hourlyRate } from "@/lib/payroll";
import {
  DAY_TYPES,
  DAY_TYPE_LABELS,
  DAY_TYPE_HINTS,
  STREAM_LABELS,
  CASUAL_LOADING,
  type DayType,
  type StaffStream,
} from "@/lib/constants";

const money = (n: number) =>
  new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(n);

/**
 * "My pay rates" — what the office has this worker on. Read-only: rates are
 * set by admin, this is purely so a worker can see them without asking.
 */
export default async function MyRatesPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.staffId) redirect("/dashboard");

  const staff = await prisma.staff.findUnique({
    where: { id: session.staffId },
    include: { payLevel: { include: { rates: true } }, rateOverrides: true },
  });
  if (!staff) redirect("/my-shifts");

  const { grid, overriddenKeys, levelName, mileageRate } =
    effectiveRates(staff);
  const casual = staff.employmentType === "CASUAL";

  // Only show streams the worker actually has rates for.
  const streams = (["NDIS", "AGED_CARE", "DVA", "CLEANING"] as StaffStream[]).filter(
    (s) => DAY_TYPES.some((d) => (grid[`${s}_${d}`] ?? 0) > 0),
  );

  return (
    <div className="space-y-4 p-4">
      <div className="rounded-[22px] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <h1 className="font-display text-lg font-extrabold text-[var(--text-primary)]">My pay rates</h1>
        <div className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Pay level</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {levelName ?? "Not set"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Employment</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {casual ? "Casual" : "Permanent"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Mileage</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {mileageRate > 0 ? `${money(mileageRate)} / km` : "-"}
            </span>
          </div>
        </div>

        {casual && (
          <p className="mt-3 rounded-2xl border border-[#f6e4bd] bg-[#fff4e0] px-3 py-2 text-xs text-amber-800">
            You&apos;re casual, so the {Math.round(CASUAL_LOADING * 100)}% casual
            loading is already included in every rate below.
          </p>
        )}
      </div>

      {streams.length === 0 ? (
        <div className="rounded-[22px] border border-[var(--border)] bg-white p-10 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eaf2ff] text-[#2a6f8a]">
            <span className="material-symbols-rounded text-[30px]">payments</span>
          </span>
          <p className="mt-3 font-bold text-[var(--text-primary)]">No pay rates set yet</p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">Ask the office to assign your pay level.</p>
        </div>
      ) : (
        streams.map((stream) => (
          <div
            key={stream}
            className="overflow-hidden rounded-[22px] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 pt-5 pb-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#e9f9f0] text-emerald-600">
                  <span className="material-symbols-rounded text-[18px]">payments</span>
                </span>
                <h2 className="font-bold text-[var(--text-primary)]">
                  {STREAM_LABELS[stream]}
                </h2>
              </div>
              {DAY_TYPES.some((d) => overriddenKeys.has(`${stream}_${d}`)) && (
                <span className="rounded-full bg-blue-100 px-2.5 py-1 text-[11px] font-bold text-blue-700">
                  Agreed rate
                </span>
              )}
            </div>
            <ul className="divide-y divide-[var(--border)]">
              {DAY_TYPES.map((d) => {
                const rate = hourlyRate(grid, stream, d as DayType);
                if (!rate) return null;
                return (
                  <li
                    key={d}
                    className="flex items-center justify-between px-5 py-3.5"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {DAY_TYPE_LABELS[d as DayType]}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {DAY_TYPE_HINTS[d as DayType]}
                      </div>
                    </div>
                    <div className="font-display text-base font-extrabold text-[var(--text-primary)]">
                      {money(rate)}
                      <span className="text-xs font-medium text-[var(--text-muted)]">
                        {" "}
                        /hr
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}

      <p className="px-1 pb-2 text-center text-xs text-[var(--text-muted)]">
        Rates are set by the office. If something looks wrong, message your
        manager — don&apos;t rely on this page for a payslip.
      </p>
    </div>
  );
}
