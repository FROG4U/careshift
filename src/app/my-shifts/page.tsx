import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

import { tzForState, dateKeyInTz, fmtInTz } from "@/lib/timezone";
import { DUTY_LABELS, type DutyKind } from "@/lib/dutyTypes";
import { Linkify } from "@/components/Linkify";

/**
 * The worker's shift list, grouped into Today / This week / This month /
 * Later. The buckets roll with the date — "this week" always means the rest
 * of the current week, not a fixed range. Tapping a shift opens its own page
 * with the map and the clock in/out button.
 */
export default async function MyShiftsPage() {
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
    select: { branchId: true, branch: { select: { state: true } } },
  });
  const tz = tzForState(me?.branch?.state);
  const branchWhere = me?.branchId ? { branchId: me.branchId } : {};

  // From the start of today (in the branch's timezone) out to ~3 months, so
  // every bucket below has something to draw on.
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const horizon = new Date(now);
  horizon.setMonth(horizon.getMonth() + 3);

  // Meetings, supervision and training they have said yes to. Without this
  // an accepted invitation disappears: the pending list only holds the ones
  // still to answer, so the time, the place and the meeting link were gone
  // the moment they tapped Accept.
  const myDuties = await prisma.dutyAttendee.findMany({
    where: {
      tenantId: session.tenantId,
      staffId: session.staffId,
      status: "ACCEPTED",
      duty: { end: { gte: new Date() } },
    },
    include: { duty: true },
    orderBy: { duty: { start: "asc" } },
    take: 10,
  });

  const shifts = await prisma.shift.findMany({
    where: {
      tenantId: session.tenantId,
      staffId: session.staffId,
      start: { gte: startOfToday, lt: horizon },
      publishState: { in: ["PUBLISHED", "ACCEPTED"] },
      ...branchWhere,
    },
    include: { client: true },
    orderBy: { start: "asc" },
  });

  const offers = shifts.filter((s) => s.publishState === "PUBLISHED");
  const mine = shifts.filter((s) => s.publishState === "ACCEPTED");

  // Shown only to workers who actually go somewhere with a card on the wall.
  const hasCards = mine.some(
    (s) => s.client.qrToken && s.status !== "COMPLETED",
  );

  // ── bucket boundaries, all in the branch's local calendar ──
  const todayKey = dateKeyInTz(now, tz);

  // End of this week (Sunday night), matching the admin schedule's Mon–Sun.
  const endOfWeek = new Date(now);
  endOfWeek.setHours(23, 59, 59, 999);
  endOfWeek.setDate(endOfWeek.getDate() + ((7 - endOfWeek.getDay()) % 7));

  // End of this month.
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

  type Row = (typeof mine)[number];
  const today: Row[] = [];
  const thisWeek: Row[] = [];
  const thisMonth: Row[] = [];
  const later: Row[] = [];

  for (const s of mine) {
    if (dateKeyInTz(s.start, tz) === todayKey) today.push(s);
    else if (s.start <= endOfWeek) thisWeek.push(s);
    else if (s.start <= endOfMonth) thisMonth.push(s);
    else later.push(s);
  }

  // The one the worker is on, or about to start — highlighted at the top.
  const active =
    mine.find((s) => s.status === "IN_PROGRESS") ??
    mine.find((s) => s.status !== "COMPLETED");

  function ShiftRow({ s }: { s: Row }) {
    const isActive = s.id === active?.id;
    const onShift = s.status === "IN_PROGRESS";
    const done = s.status === "COMPLETED";

    return (
      <Link
        href={`/my-shifts/shift/${s.id}`}
        className={`flex items-center gap-4 rounded-[22px] border bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)] transition active:scale-[0.99] ${
          onShift
            ? "border-emerald-300 ring-2 ring-emerald-100"
            : isActive
              ? "border-[var(--brand)]/30 ring-2 ring-[var(--brand)]/10"
              : "border-[var(--border)]"
        }`}
      >
        {/* Day + start time, in the branch's local clock */}
        <div
          className={`w-[54px] shrink-0 rounded-[18px] border py-2 text-center ${
            onShift
              ? "border-[#cceedd] bg-[#e9f9f0]"
              : "border-[#d4e5ff] bg-[#eaf2ff]"
          }`}
        >
          <div className="text-[10px] font-extrabold uppercase tracking-wide text-[#78716c]">
            {fmtInTz(s.start, tz, { weekday: "short" })}
          </div>
          <div className="font-display text-[20px] font-extrabold leading-none text-[var(--text-primary)]">
            {fmtInTz(s.start, tz, { day: "numeric" })}
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-bold text-[var(--text-primary)]">
            {s.client.firstName} {s.client.lastName}
          </div>
          <div className="mt-0.5 flex items-center gap-1 truncate text-[13.5px] font-semibold text-[var(--text-secondary)]">
            <span className="material-symbols-rounded text-[15px] text-[var(--text-muted)]">schedule</span>
            {fmtInTz(s.start, tz, { hour: "numeric", minute: "2-digit" })} -{" "}
            {fmtInTz(s.end, tz, { hour: "numeric", minute: "2-digit" })}
          </div>
          {s.client.address && (
            <div className="mt-1 flex items-center gap-1 truncate text-xs text-[var(--text-muted)]">
              <span className="material-symbols-rounded text-[14px]">place</span>
              <span className="truncate">{s.client.address}</span>
            </div>
          )}
        </div>

        {onShift ? (
          <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
            ON SHIFT
          </span>
        ) : done ? (
          <span className="material-symbols-rounded shrink-0 text-[22px] text-emerald-500">
            task_alt
          </span>
        ) : (
          <span className="material-symbols-rounded shrink-0 text-[var(--text-muted)]">
            chevron_right
          </span>
        )}
      </Link>
    );
  }

  function Group({
    title,
    subtitle,
    rows,
  }: {
    title: string;
    subtitle?: string;
    rows: Row[];
  }) {
    if (rows.length === 0) return null;
    return (
      <section>
        <div className="mb-2.5 flex items-baseline justify-between px-1">
          <h2 className="font-display text-[13px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
            {title}
          </h2>
          <span className="text-xs font-semibold text-[var(--text-muted)]">
            {subtitle ? `${subtitle} · ` : ""}
            {rows.length} shift{rows.length === 1 ? "" : "s"}
          </span>
        </div>
        <div className="space-y-2.5">
          {rows.map((s) => (
            <ShiftRow key={s.id} s={s} />
          ))}
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5 p-4">
      {/* Scanning the card at the door. A plain link, not a Next one: this is
          the way out of the app when there is no signal, and a client-side
          navigation needs the network the worker hasn't got. */}
      {hasCards && (
        <a
          href="/clock"
          className="flex items-center justify-between rounded-[22px] bg-[#003146] px-4 py-4 text-white shadow-[0_10px_26px_-16px_rgba(0,49,70,0.5)]"
        >
          <span className="flex items-center gap-2.5">
            <span className="material-symbols-rounded text-[24px]">
              qr_code_scanner
            </span>
            <span>
              <span className="block text-sm font-bold">Scan card</span>
              <span className="block text-xs text-white/70">
                Clock in and out where there is no signal
              </span>
            </span>
          </span>
          <span className="material-symbols-rounded text-white/60">
            chevron_right
          </span>
        </a>
      )}

      {/* Offers waiting for a yes/no live on the Pending tab. */}
      {offers.length > 0 && (
        <Link
          href="/my-shifts/pending"
          className="flex items-center justify-between rounded-[22px] border border-[#f6e4bd] bg-[#fff4e0] px-4 py-3.5 shadow-[0_1px_2px_rgba(28,25,23,0.04)]"
        >
          <span className="flex items-center gap-2.5 text-sm font-bold text-[#92610e]">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <span className="material-symbols-rounded text-[20px]">
                pending_actions
              </span>
            </span>
            {offers.length} new shift offer{offers.length === 1 ? "" : "s"} to
            review
          </span>
          <span className="material-symbols-rounded text-[#c79a3a]">
            chevron_right
          </span>
        </Link>
      )}

      {myDuties.length > 0 && (
        <section>
          <h2 className="mb-2 px-1 font-display text-sm font-extrabold text-[var(--text-primary)]">
            Meetings &amp; training
          </h2>
          <ul className="space-y-2.5">
            {myDuties.map((d) => (
              <li
                key={d.id}
                className="rounded-[22px] border border-[#ddd5f7] bg-[#f0edff] p-4"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-violet-700">
                  {DUTY_LABELS[d.duty.kind as DutyKind] ?? d.duty.kind}
                </div>
                <div className="text-base font-bold text-[var(--text-primary)]">
                  {d.duty.title}
                </div>
                <div className="text-sm font-medium text-[var(--text-secondary)]">
                  {fmtInTz(d.duty.start, tz, {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                  })}{" "}
                  · {fmtInTz(d.duty.start, tz, { hour: "numeric", minute: "2-digit" })}
                  {" - "}
                  {fmtInTz(d.duty.end, tz, { hour: "numeric", minute: "2-digit" })}
                </div>
                {d.duty.location && (
                  <div className="mt-1 text-sm text-[var(--text-secondary)]">
                    📍 <Linkify text={d.duty.location} />
                  </div>
                )}
                {d.duty.notes && (
                  <div className="mt-1 text-sm italic text-[var(--text-secondary)]">
                    <Linkify text={d.duty.notes} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Group
        title="Today"
        subtitle={fmtInTz(now, tz, { weekday: "long", day: "numeric", month: "short" })}
        rows={today}
      />
      <Group title="Rest of this week" rows={thisWeek} />
      <Group
        title="Rest of this month"
        subtitle={fmtInTz(now, tz, { month: "long" })}
        rows={thisMonth}
      />
      <Group title="Later" rows={later} />

      {mine.length === 0 && (
        <div className="rounded-[22px] border border-[var(--border)] bg-white p-10 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eaf2ff] text-[#2a6f8a]">
            <span className="material-symbols-rounded text-[30px]">event_available</span>
          </span>
          <p className="mt-3 font-bold text-[var(--text-primary)]">No shifts booked in</p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            New shifts appear here once the office sends them to you.
          </p>
        </div>
      )}

      {today.length === 0 && mine.length > 0 && (
        <p className="px-1 text-center text-xs text-[var(--text-muted)]">
          Nothing on today - your next shift is further down.
        </p>
      )}
    </div>
  );
}
