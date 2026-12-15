import Link from "next/link";
import { requireScope } from "@/lib/tenant";
import { visibleBranchWhere } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import {
  ScheduleGrid,
  type GridShift,
  type GridDay,
} from "@/components/ScheduleGrid";
import { ScheduleBranchBar } from "@/components/ScheduleBranchBar";
import { DutyBar, type DutyRow } from "./DutyBar";
import { dutyHours } from "@/lib/duties";
import { isManager } from "@/lib/roles";
import { netHoursOf, kmOf } from "@/lib/payroll";
import {
  tzForState as tzOf,
  dateKeyInTz,
  hmInTz,
  zonedParts,
} from "@/lib/timezone";

/** Monday of the week containing `d`, at local midnight. */
function weekStart(d: Date) {
  const date = new Date(d);
  date.setHours(0, 0, 0, 0);
  const day = (date.getDay() + 6) % 7; // 0 = Monday
  date.setDate(date.getDate() - day);
  return date;
}

function isoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/**
 * Compact time for the narrow grid cells: "9am", "9:30am".
 *
 * Rendered in the participant's timezone. Without one this used the server's
 * zone, which also decided which day COLUMN a shift landed in - so after the
 * October daylight-saving change a late-evening Sydney shift could show on the
 * wrong day entirely.
 */
function compactTime(d: Date, tz: string) {
  const p = zonedParts(d, tz);
  return d
    .toLocaleTimeString("en-AU", {
      hour: "numeric",
      minute: p.minute ? "2-digit" : undefined,
      timeZone: tz,
    })
    .replace(/\s/g, "")
    .toLowerCase();
}

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{
    week?: string;
    branch?: string;
    from?: string;
    to?: string;
    staff?: string;
    client?: string;
  }>;
}) {
  const { tenant, session, scope } = await requireScope();
  const { week, branch, from, to, staff: staffFilter, client: clientFilter } =
    await searchParams;
  const isAdmin =
    session.role === "ADMIN" || session.role === "SUPER_ADMIN";
  const canAuthorise = isAdmin || session.role === "COORDINATOR";

  // Date range: a custom from/to wins over the week view. Capped at 31 days so
  // the grid can't become unusably wide.
  const MAX_DAYS = 31;
  const customRange = Boolean(from && to);
  let start: Date;
  let dayCount: number;
  if (customRange) {
    start = new Date(`${from}T00:00:00`);
    const last = new Date(`${to}T00:00:00`);
    const span = Math.floor((last.getTime() - start.getTime()) / 86_400_000) + 1;
    dayCount = Math.min(Math.max(span, 1), MAX_DAYS);
  } else {
    const base = week ? new Date(`${week}T00:00:00`) : new Date();
    start = weekStart(base);
    dayCount = 7;
  }
  const end = addDays(start, dayCount);
  const todayIso = isoDate(new Date());

  // Only the branches this account may see: a branch manager gets their own
  // tab and nothing else.
  const branchRecords = await prisma.branch.findMany({
    where: { tenantId: tenant.id, ...visibleBranchWhere(scope) },
    orderBy: { createdAt: "asc" },
  });
  const branches = branchRecords.map((b) => ({
    id: b.id,
    name: b.name,
    // The state decides which public holidays apply to this calendar.
    state: b.state,
  }));

  // Selected branch schedule: the ?branch= param, else the first branch.
  const selected =
    branch && branches.some((b) => b.id === branch)
      ? branch
      : (branches[0]?.id ?? "");
  const selectedBranch = branches.find((b) => b.id === selected) ?? null;

  // Meetings, supervision and training for the same window - their own band
  // above the grid, because they have no participant to sit under.
  const dutyRows = await prisma.duty.findMany({
    where: {
      tenantId: tenant.id,
      start: { gte: start, lt: end },
      ...(selected ? { branchId: selected } : {}),
    },
    include: {
      branch: { select: { state: true } },
      attendees: {
        include: { staff: { select: { firstName: true, lastName: true } } },
      },
    },
    orderBy: { start: "asc" },
  });

  const prevWeek = isoDate(addDays(start, -7));
  const nextWeek = isoDate(addDays(start, 7));
  // Week navigation keeps the worker/participant filters, but drops a custom
  // date range (you're back to browsing week by week).
  const nav = (w?: string) => {
    const params: string[] = [];
    if (selected) params.push(`branch=${selected}`);
    if (w) params.push(`week=${w}`);
    if (staffFilter) params.push(`staff=${staffFilter}`);
    if (clientFilter) params.push(`client=${clientFilter}`);
    return `/schedule${params.length ? `?${params.join("&")}` : ""}`;
  };
  const rangeLabel = `${start.toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
  })} - ${addDays(start, dayCount - 1).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}`;

  const now = new Date();
  const fmtDay = (d: Date) =>
    d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
  const duties: DutyRow[] = dutyRows.map((d) => {
    const tz = tzOf(d.branch?.state ?? null);
    const t = (x: Date) =>
      x.toLocaleTimeString("en-AU", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: tz,
      });
    return {
      id: d.id,
      title: d.title,
      kind: d.kind,
      dateLabel: d.start.toLocaleDateString("en-AU", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: tz,
      }),
      timeLabel: `${t(d.start)} - ${t(d.end)}`,
      hours: (d.end.getTime() - d.start.getTime()) / 3600000,
      location: d.location,
      notes: d.notes,
      past: d.end < now,
      // What the edit form puts back in its date and time boxes, in the
      // branch's own zone rather than the server's.
      dateValue: dateKeyInTz(d.start, tz),
      startValue: hmInTz(d.start, tz),
      endValue: hmInTz(d.end, tz),
      attendees: d.attendees.map((a) => ({
        id: a.id,
        staffId: a.staffId,
        name: `${a.staff.firstName} ${a.staff.lastName}`,
        status: a.status,
        approval: a.approval,
        declineReason: a.declineReason,
        hours: a.hours,
      })),
    };
  });

  // Public holidays for THIS branch: national days, its own state's days, and
  // anything pinned to the branch itself. A Queensland holiday must not put
  // the Sydney roster on holiday pay.
  const holidayRows = await prisma.publicHoliday.findMany({
    where: {
      tenantId: tenant.id,
      date: { gte: start, lt: end },
      OR: [
        { state: null, branchId: null },
        ...(selectedBranch?.state ? [{ state: selectedBranch.state }] : []),
        ...(selected ? [{ branchId: selected }] : []),
      ],
    },
    select: { date: true, name: true },
  });
  const holidayByDate = new Map<string, string>();
  for (const h of holidayRows) {
    // Stored as a calendar date at UTC midnight (see settings/holidays).
    holidayByDate.set(h.date.toISOString().slice(0, 10), h.name);
  }

  const days: GridDay[] = Array.from({ length: dayCount }, (_, i) => {
    const d = addDays(start, i);
    const iso = isoDate(d);
    return {
      iso,
      weekday: d.toLocaleDateString("en-AU", { weekday: "short" }),
      dayNum: d.toLocaleDateString("en-AU", { day: "numeric", month: "short" }),
      isToday: iso === todayIso,
      holiday: holidayByDate.get(iso) ?? null,
    };
  });

  // Everything on this page is scoped to the selected branch. When there is no
  // branch yet, `selected` is "" and these queries return nothing (the grid is
  // not rendered in that case).
  const [rawShifts, allStaff, allClients] = await Promise.all([
    prisma.shift.findMany({
      where: {
        tenantId: tenant.id,
        branchId: selected,
        start: { gte: start, lt: end },
        ...(staffFilter ? { staffId: staffFilter } : {}),
        ...(clientFilter ? { clientId: clientFilter } : {}),
      },
      include: {
        client: true,
        staff: true,
        tasks: { orderBy: [{ dueTime: "asc" }, { sortOrder: "asc" }] },
        branch: { select: { state: true } },
        // Needed to show what a completed shift actually ran to: paid hours
        // are net of breaks, and mileage comes from tracked trips.
        pauses: true,
        transports: { select: { km: true } },
      },
      orderBy: { start: "asc" },
    }),
    prisma.staff.findMany({
      where: { tenantId: tenant.id, active: true, branchId: selected },
      orderBy: { firstName: "asc" },
    }),
    prisma.client.findMany({
      where: {
        tenantId: tenant.id,
        active: true,
        // Participants not yet given a branch are head office's to place.
        ...(scope.headOffice
          ? { OR: [{ branchId: selected }, { branchId: null }] }
          : { branchId: selected }),
      },
      orderBy: { firstName: "asc" },
    }),
  ]);

  // Narrow the grid rows to match the filters (full lists stay for the
  // dropdowns and the add-shift dialog).
  const staff = staffFilter
    ? allStaff.filter((s) => s.id === staffFilter)
    : allStaff;
  const clients = clientFilter
    ? allClients.filter((c) => c.id === clientFilter)
    : allClients;
  const filtersOn = Boolean(customRange || staffFilter || clientFilter);

  const shifts: GridShift[] = rawShifts.map((s) => {
    const tz = tzOf(s.branch?.state ?? null);
    return {
    id: s.id,
    staffId: s.staffId,
    clientId: s.clientId,
    dayIso: dateKeyInTz(s.start, tz),
    timeLabel: `${compactTime(s.start, tz)}-${compactTime(s.end, tz)}`,
    startHm: hmInTz(s.start, tz),
    endHm: hmInTz(s.end, tz),
    clientName: `${s.client.firstName} ${s.client.lastName}`,
    staffName: s.staff ? `${s.staff.firstName} ${s.staff.lastName}` : null,
    status: s.status,
    overAgreement: s.overAgreement,
    publishState: s.publishState,
    rejectionReason: s.rejectionReason,
    hours:
      (new Date(s.end).getTime() - new Date(s.start).getTime()) / 3_600_000,
    tasks: s.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      completed: t.completedAt != null,
    })),
    // Completed shifts show what actually happened rather than what was
    // planned. Null when they never clocked in, so the card falls back to
    // showing nothing rather than a misleading 0.
    clockLabel:
      s.clockInAt && s.clockOutAt
        ? `${compactTime(s.clockInAt, tz)}-${compactTime(s.clockOutAt, tz)}`
        : null,
    workedHours: s.clockInAt && s.clockOutAt ? netHoursOf(s) : null,
    km: kmOf(s) || null,
    };
  });

  const usedByClient: Record<string, number> = {};
  for (const s of shifts) {
    if (s.status !== "CANCELLED")
      usedByClient[s.clientId] = (usedByClient[s.clientId] ?? 0) + s.hours;
  }

  return (
    <div className="p-6 lg:p-8">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#eaf2ff] text-[#2563a8]">
            <span className="material-symbols-rounded text-[24px]">calendar_month</span>
          </span>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              Schedule
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              {selectedBranch
                ? `${selectedBranch.name} · ${customRange ? "" : "week of "}${rangeLabel}`
                : "Create a branch schedule to start rostering"}
            </p>
          </div>
        </div>
        {selected && (
          <div className="flex items-center gap-2">
            <Link
              href={nav(prevWeek)}
              className="rounded-full border border-[var(--border)] bg-white px-3 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
            >
              ←
            </Link>
            <Link
              href={nav()}
              className="rounded-full border border-[var(--border)] bg-white px-4 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
            >
              Today
            </Link>
            <Link
              href={nav(nextWeek)}
              className="rounded-full border border-[var(--border)] bg-white px-3 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
            >
              →
            </Link>
          </div>
        )}
      </header>

      <ScheduleBranchBar
        branches={branches}
        selected={selected}
        week={week}
        isAdmin={isAdmin && scope.headOffice}
      />

      {/* Filters: date range, worker, participant */}
      {selected && (
        <form
          method="get"
          action="/schedule"
          className="mb-4 flex flex-wrap items-end gap-3 rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
        >
          <input type="hidden" name="branch" value={selected} />

          <label className="text-xs font-medium text-[#78716c]">
            From
            <input
              type="date"
              name="from"
              defaultValue={from ?? ""}
              className="mt-1 block rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--brand)]"
            />
          </label>
          <label className="text-xs font-medium text-[#78716c]">
            To
            <input
              type="date"
              name="to"
              defaultValue={to ?? ""}
              className="mt-1 block rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--brand)]"
            />
          </label>

          <label className="text-xs font-medium text-[#78716c]">
            Worker
            <select
              name="staff"
              defaultValue={staffFilter ?? ""}
              className="mt-1 block min-w-40 rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--brand)]"
            >
              <option value="">All workers</option>
              {allStaff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.firstName} {s.lastName}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-medium text-[#78716c]">
            Participant
            <select
              name="client"
              defaultValue={clientFilter ?? ""}
              className="mt-1 block min-w-40 rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--brand)]"
            >
              <option value="">All participants</option>
              {allClients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.firstName} {c.lastName}
                </option>
              ))}
            </select>
          </label>

          <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90">
            Apply
          </button>
          {filtersOn && (
            <Link
              href={`/schedule?branch=${selected}`}
              className="rounded-2xl px-3 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]"
            >
              Clear
            </Link>
          )}
          {filtersOn && (
            <span className="ml-auto self-center text-xs text-[#a8a29e]">
              Showing {rawShifts.length} shift
              {rawShifts.length === 1 ? "" : "s"}
            </span>
          )}
        </form>
      )}

      {selected ? (
        <>
          <DutyBar
            duties={duties}
            staff={staff.map((x) => ({
              id: x.id,
              name: `${x.firstName} ${x.lastName}`,
            }))}
            branchId={selected}
            weekLabel={`${fmtDay(start)} - ${fmtDay(addDays(start, dayCount - 1))}`}
            canManage={isManager(session.role)}
          />

          <ScheduleGrid
            days={days}
            branchId={selected}
            staff={staff.map((s) => ({
              id: s.id,
              name: `${s.firstName} ${s.lastName}`,
            }))}
            shifts={shifts}
            clients={clients.map((c) => ({
              id: c.id,
              name: `${c.firstName} ${c.lastName}`,
              weeklyHours: c.weeklyHours ?? null,
              usedHours: usedByClient[c.id] ?? 0,
            }))}
            canAuthorise={canAuthorise}
            weekIso={isoDate(start)}
          />
          <p className="mt-3 text-xs text-[#a8a29e]">
            Tip: hover a day cell to add a shift, drag a shift between staff or
            days to reassign, and drop onto “Open shifts” to unassign. Staff rows
            show workers assigned to {selectedBranch?.name}.
          </p>
        </>
      ) : (
        <div className="rounded-[22px] border border-dashed border-[var(--border)] bg-white p-12 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eaf2ff] text-2xl">
            🗓️
          </div>
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            No schedules yet
          </h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[#78716c]">
            {isAdmin
              ? "Click “+ Add schedule” above to create your first branch, then start adding shifts to it."
              : "Ask an admin to add a branch schedule."}
          </p>
        </div>
      )}
    </div>
  );
}
