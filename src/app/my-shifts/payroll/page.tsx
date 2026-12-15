import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fmtDate } from "@/lib/format";
import type { FrozenDetail } from "@/lib/payReportTypes";
import {
  DAY_TYPE_LABELS,
  STREAM_LABELS,
  type DayType,
  type StaffStream,
} from "@/lib/constants";

/**
 * One shift as it was when the run was completed (see PayrollLine.detail).
 * Shared with the code that writes it and the export that reads it, so the
 * three can't drift apart.
 */
type Detail = FrozenDetail;

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const bandLabel = (band: string) => DAY_TYPE_LABELS[band as DayType] ?? band;

/** Colour per band, matching the office's pay report. */
const BAND_STYLE: Record<string, string> = {
  WEEKDAY: "bg-[#f1ece3] text-[#57534e]",
  WEEKDAY_DAY: "bg-[#f1ece3] text-[#57534e]",
  AFTERNOON_SHIFT: "bg-sky-100 text-sky-700",
  NIGHT_SHIFT: "bg-indigo-100 text-indigo-700",
  SATURDAY: "bg-amber-100 text-amber-700",
  SUNDAY: "bg-orange-100 text-orange-700",
  PUBLIC_HOLIDAY: "bg-rose-100 text-rose-700",
};

const money = (n: number) =>
  new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(n);

/**
 * "My payroll" - every pay run the office has completed for this worker.
 *
 * Reads the frozen PayrollLine written at completion, not a live
 * recalculation. That is the point: these are figures that have been paid, so
 * they must not shift if a shift is edited afterwards.
 */
export default async function MyPayrollPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.staffId) redirect("/dashboard");

  const tenant = await prisma.tenant.findUnique({
    where: { id: session.tenantId },
    select: { superRate: true },
  });
  const superRate = tenant?.superRate ?? 0;

  const lines = await prisma.payrollLine.findMany({
    where: {
      tenantId: session.tenantId,
      staffId: session.staffId,
      period: { status: "APPROVED" },
    },
    include: {
      period: {
        select: {
          startDate: true,
          endDate: true,
          approvedAt: true,
          branch: { select: { name: true } },
        },
      },
    },
    orderBy: { period: { startDate: "desc" } },
  });

  return (
    <div className="mx-auto max-w-md px-4 py-5">
      <h1 className="mb-1 font-display text-xl font-extrabold text-[var(--text-primary)]">My payroll</h1>
      <p className="mb-4 text-sm text-[var(--text-secondary)]">
        Pay runs the office has completed. These are the figures you were paid,
        fixed at the time each run was completed.
      </p>

      {lines.length === 0 ? (
        <div className="rounded-[22px] border border-[var(--border)] bg-white p-10 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e9f9f0] text-emerald-600">
            <span className="material-symbols-rounded text-[30px]">payments</span>
          </span>
          <p className="mt-3 font-bold text-[var(--text-primary)]">
            No completed pay runs yet
          </p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            When the office completes a pay run you worked in, it appears here
            and you get a notification.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {lines.map((l) => (
            <section
              key={l.id}
              className="rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                    Pay period
                  </div>
                  <div className="text-base font-bold text-[var(--text-primary)]">
                    {fmtDate(l.period.startDate)} - {fmtDate(l.period.endDate)}
                  </div>
                  {l.period.branch && (
                    <div className="text-xs text-[var(--text-secondary)]">{l.period.branch.name}</div>
                  )}
                </div>
                <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                  Paid
                </span>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <Stat label="Shifts" value={String(l.shifts)} />
                <Stat label="Hours" value={l.hours.toFixed(2)} />
                <Stat label="Mileage" value={`${l.km.toFixed(1)} km`} />
              </div>

              {/* Hours by penalty band: why Sunday work is paid differently. */}
              {(() => {
                const bands = parse<Record<string, number>>(l.bands);
                if (!bands || Object.keys(bands).length === 0) return null;
                return (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {Object.entries(bands).map(([band, hours]) => (
                      <span
                        key={band}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          BAND_STYLE[band] ?? "bg-[#f1ece3] text-[#57534e]"
                        }`}
                      >
                        {bandLabel(band)} {hours.toFixed(1)}h
                      </span>
                    ))}
                  </div>
                );
              })()}

              <div className="mt-3 space-y-1 border-t border-[#f1ece3] pt-3 text-sm">
                <div className="flex justify-between text-[#57534e]">
                  <span>Wages</span>
                  <span className="tabular-nums">{money(l.wagePay)}</span>
                </div>
                <div className="flex justify-between text-[#57534e]">
                  <span>Mileage allowance</span>
                  <span className="tabular-nums">{money(l.kmPay)}</span>
                </div>
                <div className="flex justify-between pt-1 text-base font-bold text-[#1c1917]">
                  <span>Total pay</span>
                  <span className="tabular-nums">{money(l.total)}</span>
                </div>
              </div>

              {/* The same exact figures the office sends to payroll, so a
                  worker can check their payslip line by line rather than
                  having to add up the shifts themselves. */}
              {(() => {
                const bands = parse<Record<string, number>>(l.bands);
                const detail = parse<Detail[]>(l.detail);
                if (!bands || Object.keys(bands).length === 0) return null;
                // One line per band AND rate: two participants on different
                // funding pay different rates for the same kind of hour.
                const earnings = new Map<
                  string,
                  { band: string; stream?: string; rate: number; hours: number }
                >();
                for (const d of detail ?? []) {
                  const key = `${d.band}|${d.stream ?? ""}|${d.rate}`;
                  const cur = earnings.get(key) ?? {
                    band: d.band,
                    stream: d.stream,
                    rate: d.rate,
                    hours: 0,
                  };
                  cur.hours += d.hours;
                  earnings.set(key, cur);
                }
                // Older pay runs were frozen before shift detail was kept.
                const rows = earnings.size
                  ? [...earnings.values()]
                  : Object.entries(bands).map(([band, hours]) => ({
                      band,
                      stream: undefined,
                      rate: 0,
                      hours,
                    }));
                return (
                  <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[#faf8f5] p-3">
                    <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">
                      Payroll - exact figures
                    </div>
                    <table className="w-full text-xs">
                      <thead className="text-left text-[#a8a29e]">
                        <tr>
                          <th className="py-1 font-medium">Earnings rate</th>
                          <th className="py-1 text-right font-medium">Hours / KM</th>
                          <th className="py-1 text-right font-medium">Rate</th>
                          <th className="py-1 text-right font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody className="tabular-nums">
                        {rows.map((e) => (
                          <tr
                            key={`${e.band}|${e.stream ?? ""}|${e.rate}`}
                            className="border-t border-[#f1ece3]"
                          >
                            <td className="py-1.5 text-[#44403c]">
                              {bandLabel(e.band)}
                              {e.stream ? (
                                <span className="text-[#a8a29e]">
                                  {" "}
                                  · {STREAM_LABELS[e.stream as StaffStream] ?? e.stream}
                                </span>
                              ) : null}
                            </td>
                            <td className="py-1.5 text-right font-semibold text-[#1c1917]">
                              {e.hours.toFixed(4)}
                            </td>
                            <td className="py-1.5 text-right text-[#57534e]">
                              {e.rate ? e.rate.toFixed(2) : "-"}
                            </td>
                            <td className="py-1.5 text-right text-[#44403c]">
                              {e.rate ? money(e.hours * e.rate) : "-"}
                            </td>
                          </tr>
                        ))}
                        {l.km > 0 && (
                          <tr className="border-t border-[#f1ece3]">
                            <td className="py-1.5 text-[#44403c]">Transport</td>
                            <td className="py-1.5 text-right font-semibold text-[#1c1917]">
                              {l.km.toFixed(4)}
                            </td>
                            <td className="py-1.5 text-right text-[#57534e]">
                              {(l.kmPay / l.km).toFixed(2)}
                            </td>
                            <td className="py-1.5 text-right text-[#44403c]">
                              {money(l.kmPay)}
                            </td>
                          </tr>
                        )}
                        <tr className="border-t-2 border-[var(--border)] font-bold text-[var(--text-primary)]">
                          <td className="py-1.5" colSpan={3}>
                            Total before tax
                          </td>
                          <td className="py-1.5 text-right">{money(l.total)}</td>
                        </tr>
                        {superRate > 0 && (
                          <tr className="text-[#78716c]">
                            <td className="py-1.5" colSpan={3}>
                              Super {(superRate * 100).toFixed(1)}% of wages, paid
                              to your fund
                            </td>
                            <td className="py-1.5 text-right">
                              {money(l.wagePay * superRate)}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                );
              })()}

              {/* Shift by shift, so they can check the total themselves. */}
              {(() => {
                const detail = parse<Detail[]>(l.detail);
                if (!detail || detail.length === 0) return null;
                return (
                  <details className="mt-3 border-t border-[#f1ece3] pt-3">
                    <summary className="cursor-pointer list-none text-sm font-semibold text-[var(--brand)]">
                      See the {detail.length} shift{detail.length === 1 ? "" : "s"} behind this
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {detail.map((d, i) => (
                        <li key={i} className="rounded-2xl border border-[var(--border)] bg-[#faf8f5] p-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-[var(--text-primary)]">{d.date}</div>
                              <div className="truncate text-xs text-[var(--text-secondary)]">
                                {d.time} · {d.client}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div className="text-sm font-bold text-[var(--text-primary)]">{money(d.pay)}</div>
                              <div className="text-[11px] text-[var(--text-secondary)]">
                                {d.hours.toFixed(2)}h{d.rate > 0 ? ` @ ${money(d.rate)}/h` : ""}
                              </div>
                            </div>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                BAND_STYLE[d.band] ?? "bg-[#f1ece3] text-[#57534e]"
                              }`}
                            >
                              {bandLabel(d.band)}
                              {d.holiday ? ` · ${d.holiday}` : ""}
                            </span>
                            {d.km > 0 && (
                              <span className="text-[11px] text-[#78716c]">
                                {d.km.toFixed(1)} km · {money(d.kmPay)}
                              </span>
                            )}
                            {d.extraHours ? (
                              <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                                includes {Math.round(d.extraHours * 60)} min extra time
                                the office approved
                              </span>
                            ) : null}
                            {d.topUpHours ? (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                includes {Math.round(d.topUpHours * 60)} min to the 2 hour
                                minimum
                              </span>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-[11px] text-[#a8a29e]">
                      Pay counts the time inside your rostered hours, less any breaks.
                      Every shift you attend is paid at least 2 hours.
                      Something look wrong? Tell the office before the next pay run.
                    </p>
                  </details>
                );
              })()}

              {l.period.approvedAt && (
                <p className="mt-2 text-[11px] text-[#a8a29e]">
                  Completed {fmtDate(l.period.approvedAt)}. Before tax and super.
                </p>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-[#d4e5ff] bg-[#eaf2ff] px-2 py-2">
      <div className="font-display text-base font-extrabold text-[var(--text-primary)]">{value}</div>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{label}</div>
    </div>
  );
}
