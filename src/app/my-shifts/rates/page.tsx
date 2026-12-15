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
      <div className="rounded-[20px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
        <h1 className="text-lg font-bold text-[#1c1917]">My pay rates</h1>
        <div className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-[#78716c]">Pay level</span>
            <span className="font-semibold text-[#1c1917]">
              {levelName ?? "Not set"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#78716c]">Employment</span>
            <span className="font-semibold text-[#1c1917]">
              {casual ? "Casual" : "Permanent"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#78716c]">Mileage</span>
            <span className="font-semibold text-[#1c1917]">
              {mileageRate > 0 ? `${money(mileageRate)} / km` : "—"}
            </span>
          </div>
        </div>

        {casual && (
          <p className="mt-3 rounded-2xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
            You&apos;re casual, so the {Math.round(CASUAL_LOADING * 100)}% casual
            loading is already included in every rate below.
          </p>
        )}
      </div>

      {streams.length === 0 ? (
        <div className="rounded-[20px] border border-[#e8e2d9] bg-white p-8 text-center text-sm text-[#a8a29e]">
          No pay rates set yet. Ask the office to assign your pay level.
        </div>
      ) : (
        streams.map((stream) => (
          <div
            key={stream}
            className="overflow-hidden rounded-[20px] border border-[#e8e2d9] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]"
          >
            <div className="flex items-center justify-between border-b border-[#f1ece3] px-4 py-3">
              <h2 className="font-semibold text-[#1c1917]">
                {STREAM_LABELS[stream]}
              </h2>
              {DAY_TYPES.some((d) => overriddenKeys.has(`${stream}_${d}`)) && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700">
                  Agreed rate
                </span>
              )}
            </div>
            <ul className="divide-y divide-[#faf6ef]">
              {DAY_TYPES.map((d) => {
                const rate = hourlyRate(grid, stream, d as DayType);
                if (!rate) return null;
                return (
                  <li
                    key={d}
                    className="flex items-center justify-between px-4 py-3"
                  >
                    <div>
                      <div className="text-sm font-medium text-[#292524]">
                        {DAY_TYPE_LABELS[d as DayType]}
                      </div>
                      <div className="text-xs text-[#a8a29e]">
                        {DAY_TYPE_HINTS[d as DayType]}
                      </div>
                    </div>
                    <div className="text-base font-bold text-[#1c1917]">
                      {money(rate)}
                      <span className="text-xs font-medium text-[#a8a29e]">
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

      <p className="px-1 pb-2 text-center text-xs text-[#a8a29e]">
        Rates are set by the office. If something looks wrong, message your
        manager — don&apos;t rely on this page for a payslip.
      </p>
    </div>
  );
}
