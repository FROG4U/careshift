import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fmtDate, fmtTime } from "@/lib/format";
import { ShiftNotes } from "@/components/ShiftNotes";
import { SubmittedNotes } from "@/components/SubmittedNotes";
import { netHoursOf } from "@/lib/payroll";

export default async function CompletedShiftsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.staffId) redirect("/dashboard");

  const account = await prisma.user.findUnique({
    where: { id: session.id },
    select: { status: true },
  });
  if (!account || account.status !== "APPROVED") redirect("/pending");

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
      ...branchWhere,
    },
    include: {
      client: true,
      transports: true,
      pauses: true,
      tasks: { orderBy: [{ dueTime: "asc" }, { sortOrder: "asc" }] },
    },
    orderBy: { start: "desc" },
    take: 100,
  });

  // Paid hours, using the same rule as payroll (the overlap of clocked and
  // rostered time, minus breaks). Showing raw clocked time here would
  // contradict what the worker sees on My Pay.
  const workedHours = (s: (typeof shifts)[number]) => {
    if (!s.clockInAt || !s.clockOutAt) return 0;
    return netHoursOf(s);
  };
  const kmOf = (s: (typeof shifts)[number]) =>
    (s.transports.reduce((sum, t) => sum + t.km, 0) || (s.mileageKm ?? 0));

  // Group by month.
  const groups = new Map<string, typeof shifts>();
  for (const s of shifts) {
    const key = new Date(s.start).toLocaleDateString("en-AU", {
      month: "long",
      year: "numeric",
    });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }

  const totalHours = shifts.reduce((sum, s) => sum + workedHours(s), 0);
  const totalKm = shifts.reduce((sum, s) => sum + kmOf(s), 0);

  return (
    <div className="space-y-4 p-4">
      {/* Totals */}
      <div className="grid grid-cols-3 gap-3">
        <Stat icon="event_available" value={shifts.length.toString()} label="shifts" tone="blue" />
        <Stat icon="schedule" value={totalHours.toFixed(0)} label="hours" tone="mint" />
        <Stat icon="directions_car" value={totalKm.toFixed(0)} label="km" tone="violet" />
      </div>

      {shifts.length === 0 && (
        <div className="rounded-[22px] border border-[var(--border)] bg-white p-10 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e9f9f0] text-emerald-600">
            <span className="material-symbols-rounded text-[30px]">task_alt</span>
          </span>
          <p className="mt-3 font-bold text-[var(--text-primary)]">No completed shifts yet</p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">Finished shifts appear here.</p>
        </div>
      )}

      {[...groups.entries()].map(([month, list]) => (
        <section key={month}>
          <h2 className="mb-2 px-1 text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
            {month}
          </h2>
          <div className="space-y-3">
            {list.map((s) => {
              const km = kmOf(s);
              const hasNotes = !!s.progressNote?.trim();
              return (
                <div
                  key={s.id}
                  className="rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                        {fmtDate(s.start)}
                      </div>
                      <div className="text-base font-bold text-[var(--text-primary)]">
                        {s.client.firstName} {s.client.lastName}
                      </div>
                    </div>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-700">
                      {workedHours(s).toFixed(1)} h
                    </span>
                  </div>

                  {s.clockInAt && (
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 font-semibold text-emerald-700">
                        <span
                          className="material-symbols-rounded text-[16px] leading-none"
                          style={{ fontVariationSettings: "'FILL' 0" }}
                        >
                          schedule
                        </span>
                        In {fmtTime(s.clockInAt)}
                        {s.clockOutAt && ` · Out ${fmtTime(s.clockOutAt)}`}
                      </span>
                      {km > 0 && (
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-violet-50 px-2.5 py-1.5 font-semibold text-violet-700">
                          <span
                            className="material-symbols-rounded text-[16px] leading-none"
                            style={{ fontVariationSettings: "'FILL' 0" }}
                          >
                            directions_car
                          </span>
                          {km.toFixed(1)} km
                        </span>
                      )}
                    </div>
                  )}

                  {s.tasks.length > 0 && (
                    <div className="mt-3 rounded-2xl border border-[#cceedd] bg-[#e9f9f0] p-3">
                      <div className="mb-1.5 text-xs font-bold text-emerald-700">
                        Tasks · {s.tasks.filter((t) => t.completedAt).length} of{" "}
                        {s.tasks.length} done
                      </div>
                      <ul className="space-y-1">
                        {s.tasks.map((t) => (
                          <li
                            key={t.id}
                            className="flex items-start gap-1.5 text-xs"
                          >
                            <span
                              className={`material-symbols-rounded text-[15px] leading-4 ${
                                t.completedAt ? "text-emerald-600" : "text-[#d6cec2]"
                              }`}
                            >
                              {t.completedAt ? "check_circle" : "radio_button_unchecked"}
                            </span>
                            <span
                              className={
                                t.completedAt ? "text-[#57534e]" : "text-[#a8a29e]"
                              }
                            >
                              {t.title}
                              {t.dueTime && ` (${t.dueTime})`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="mt-3">
                    {hasNotes ? (
                      <SubmittedNotes
                        shiftId={s.id}
                        note={s.progressNote ?? ""}
                        approved={s.approval === "APPROVED"}
                        edited={s.progressNoteEditedAt != null}
                      />
                    ) : (
                      <div id={`notes-${s.id}`}>
                        <div className="mb-2 flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-700">
                          <span className="material-symbols-rounded text-[16px]">warning</span>
                          Shift notes needed for payroll
                        </div>
                        <ShiftNotes
                          shiftId={s.id}
                          clockOutIso={s.clockOutAt?.toISOString() ?? null}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function Stat({
  icon,
  value,
  label,
  tone,
}: {
  icon: string;
  value: string;
  label: string;
  tone: "blue" | "mint" | "violet";
}) {
  const tones = {
    blue: "bg-[#eaf2ff] border-[#d4e5ff] text-[#2a6f8a]",
    mint: "bg-[#e9f9f0] border-[#cceedd] text-emerald-600",
    violet: "bg-[#f0edff] border-[#ddd5f7] text-violet-600",
  } as const;
  return (
    <div className={`rounded-[22px] border p-4 text-center ${tones[tone]}`}>
      <span className="material-symbols-rounded text-[20px]">{icon}</span>
      <div className="font-display text-3xl font-extrabold text-[var(--text-primary)]">{value}</div>
      <div className="text-xs font-semibold text-[var(--text-secondary)]">{label}</div>
    </div>
  );
}
