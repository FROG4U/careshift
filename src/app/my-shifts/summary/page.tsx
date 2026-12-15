import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { netHoursOf } from "@/lib/payroll";

type Period = "day" | "week" | "month";

function rangeFor(period: Period) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (period === "week") {
    const day = (start.getDay() + 6) % 7; // Monday = 0
    start.setDate(start.getDate() - day);
  } else if (period === "month") {
    start.setDate(1);
  }
  const end = new Date(start);
  if (period === "day") end.setDate(end.getDate() + 1);
  else if (period === "week") end.setDate(end.getDate() + 7);
  else end.setMonth(end.getMonth() + 1);
  return { start, end };
}

export default async function SummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.staffId) redirect("/dashboard");

  const account = await prisma.user.findUnique({
    where: { id: session.id },
    select: { status: true },
  });
  if (!account || account.status !== "APPROVED") redirect("/pending");

  const { period: rawPeriod } = await searchParams;
  const period: Period =
    rawPeriod === "day" || rawPeriod === "month" ? rawPeriod : "week";
  const { start, end } = rangeFor(period);

  // Workers only see shifts from their assigned branch (if one is set).
  const me = await prisma.staff.findUnique({
    where: { id: session.staffId },
    select: { branchId: true },
  });
  const branchWhere = me?.branchId ? { branchId: me.branchId } : {};

  const shifts = await prisma.shift.findMany({
    where: {
      tenantId: session.tenantId,
      staffId: session.staffId,
      status: "COMPLETED",
      clockInAt: { gte: start, lt: end },
      ...branchWhere,
    },
    include: { client: true, pauses: true, transports: true },
  });

  // Paid hours, same rule as payroll (overlap of clocked and rostered time,
  // minus breaks) so this agrees with My Pay. Mileage = Σ transport km.
  type Agg = { name: string; hours: number; km: number; shifts: number };
  const byClient = new Map<string, Agg>();
  let totalHours = 0;
  let totalKm = 0;

  for (const s of shifts) {
    if (!s.clockInAt || !s.clockOutAt) continue;
    const worked = netHoursOf(s);
    const km = (s.transports.reduce((sum, t) => sum + t.km, 0) || (s.mileageKm ?? 0));

    totalHours += worked;
    totalKm += km;

    const key = s.clientId;
    const agg =
      byClient.get(key) ??
      {
        name: `${s.client.firstName} ${s.client.lastName}`,
        hours: 0,
        km: 0,
        shifts: 0,
      };
    agg.hours += worked;
    agg.km += km;
    agg.shifts += 1;
    byClient.set(key, agg);
  }

  const clients = [...byClient.values()].sort((a, b) => b.hours - a.hours);

  const periods: { key: Period; label: string }[] = [
    { key: "day", label: "Today" },
    { key: "week", label: "This week" },
    { key: "month", label: "This month" },
  ];

  return (
    <div className="space-y-4 p-4">
        {/* Period toggle */}
        <div className="flex gap-2">
          {periods.map((p) => (
            <Link
              key={p.key}
              href={`/my-shifts/summary?period=${p.key}`}
              className={`flex-1 rounded-full py-2 text-center text-sm transition ${
                period === p.key
                  ? "bg-[#003146] font-bold text-white"
                  : "border border-[var(--border)] bg-white font-semibold text-[var(--text-secondary)]"
              }`}
            >
              {p.label}
            </Link>
          ))}
        </div>

        {/* Totals */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-[22px] border border-[#d4e5ff] bg-[#eaf2ff] p-4 text-center">
            <div className="font-display text-3xl font-extrabold text-[var(--text-primary)]">
              {totalHours.toFixed(1)}
            </div>
            <div className="text-xs font-semibold text-[var(--text-secondary)]">hours worked</div>
          </div>
          <div className="rounded-[22px] border border-[#ddd5f7] bg-[#f0edff] p-4 text-center">
            <div className="font-display text-3xl font-extrabold text-[var(--text-primary)]">
              {totalKm.toFixed(1)}
            </div>
            <div className="text-xs font-semibold text-[var(--text-secondary)]">km travelled</div>
          </div>
          <div className="rounded-[22px] border border-[#cceedd] bg-[#e9f9f0] p-4 text-center">
            <div className="font-display text-3xl font-extrabold text-[var(--text-primary)]">
              {shifts.length}
            </div>
            <div className="text-xs font-semibold text-[var(--text-secondary)]">shifts</div>
          </div>
        </div>

        {/* Per-client breakdown */}
        <div className="overflow-hidden rounded-[22px] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-5 pt-5 pb-4">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#eaf2ff] text-[#2a6f8a]">
              <span className="material-symbols-rounded text-[18px]">groups</span>
            </span>
            <h2 className="font-bold text-[var(--text-primary)]">By participant</h2>
          </div>
          {clients.length === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--text-muted)]">
              No completed shifts in this period.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {clients.map((c) => (
                <li key={c.name} className="flex items-center justify-between px-5 py-3.5">
                  <div>
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      {c.name}
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {c.shifts} shift{c.shifts === 1 ? "" : "s"}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      {c.hours.toFixed(1)} h
                    </div>
                    {c.km > 0 && (
                      <div className="text-xs font-semibold text-violet-600">
                        {c.km.toFixed(1)} km
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
    </div>
  );
}
