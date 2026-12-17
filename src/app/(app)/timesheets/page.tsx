import { requireScope } from "@/lib/tenant";
import { isAdmin } from "@/lib/roles";
import { opsWhere, visibleBranchWhere } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import { fmtDate, fmtTime, initials } from "@/lib/format";
import { kmOf, netHoursOf } from "@/lib/payroll";
import { setApproval } from "./actions";
import { ShiftDetail, type ShiftDetailData } from "./ShiftDetail";
import { ManualShiftForm } from "./ManualShiftForm";
import { DayShiftRepair } from "@/components/DayShiftRepair";
import { TripRepair } from "@/components/TripRepair";
import { findShortTrips } from "@/lib/tripRepair";
import { isDayShifted } from "@/lib/dayShift";
import { hmInTz, tzForState, dateKeyInTz } from "@/lib/timezone";
import type { LatLng } from "@/components/ShiftMap";
import { DEFAULT_GEOFENCE_FT } from "@/lib/constants";
import { gpsQualityOf } from "@/lib/gpsQuality";

function grossHours(a: Date | null, b: Date | null) {
  if (!a || !b) return 0;
  return (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;
}

const FT_PER_M = 3.28084;

const approvalStyle: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-700",
  APPROVED: "bg-emerald-100 text-emerald-700",
  REJECTED: "bg-rose-100 text-rose-700",
};

export default async function TimesheetsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    from?: string;
    to?: string;
    month?: string;
    client?: string;
    staff?: string;
    branch?: string;
  }>;
}) {
  const { tenant, scope, session } = await requireScope();
  // Changing the rota changes what is paid, so it is admin level only.
  const adminLevel = isAdmin(session.role);
  const { q, from, to, month, client, staff, branch } = await searchParams;
  const query = (q ?? "").trim().toLowerCase();

  // Date window: a chosen month takes precedence, else the from/to range.
  let start: Date | undefined;
  let end: Date | undefined;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split("-").map(Number);
    start = new Date(y, m - 1, 1);
    end = new Date(y, m, 1);
  } else {
    if (from) start = new Date(`${from}T00:00:00`);
    if (to) {
      end = new Date(`${to}T00:00:00`);
      end.setDate(end.getDate() + 1); // inclusive of the "to" day
    }
  }

  // Nothing asked for means this month, not everything ever. The page used to
  // open on the entire history, which is a very long scroll by the second
  // year and buries the only rows that need doing anything about. Anything
  // still waiting for approval is added back below, whatever month it is in.
  const showAll = month === "all";
  const defaultedToThisMonth = !showAll && !month && !from && !to;
  if (defaultedToThisMonth) {
    const now = new Date();
    start = new Date(now.getFullYear(), now.getMonth(), 1);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  }
  if (showAll) {
    start = undefined;
    end = undefined;
  }

  // Who acknowledged a handover — the shift only stores the staff id.
  const staffNames = new Map(
    (
      await prisma.staff.findMany({
        where: { tenantId: tenant.id },
        select: { id: true, firstName: true, lastName: true },
      })
    ).map((st) => [st.id, `${st.firstName} ${st.lastName}`]),
  );

  const rows = await prisma.shift.findMany({
    where: {
      tenantId: tenant.id,
      status: "COMPLETED",
      ...opsWhere(scope),
      ...(client ? { clientId: client } : {}),
      ...(staff ? { staffId: staff } : {}),
      ...(branch ? { branchId: branch } : {}),
      // The date window filters the HISTORY. Anything still awaiting approval
      // comes through regardless: a shift from six weeks ago that nobody has
      // signed off is the single most important row on this page, and the
      // month filter was hiding it.
      ...(start || end
        ? {
            OR: [
              { approval: "PENDING" },
              {
                start: {
                  ...(start ? { gte: start } : {}),
                  ...(end ? { lt: end } : {}),
                },
              },
            ],
          }
        : {}),
    },
    include: {
      client: true,
      staff: true,
      pauses: true,
      branch: { select: { state: true } },
      clockAttempts: { orderBy: { createdAt: "asc" } },
      // The scans behind a QR clock, so the panel can say whether the phone
      // actually knew where it was. A scan with no position is the one way
      // this can be faked, so it has to be visible here and not only on the
      // participant's card page.
      qrScans: { orderBy: { scannedAt: "asc" } },
      rosterEdits: { orderBy: { createdAt: "desc" } },
      transports: {
        include: {
          points: { orderBy: { at: "asc" } },
          speedEvents: { orderBy: { overByKmh: "desc" } },
        },
      },
    },
    // Newest shift first, full stop. Sorting by approval first put the
    // already-approved ones at the top (APPROVED sorts before PENDING), so
    // yesterday's work sat below last month's.
    orderBy: { start: "desc" },
  });

  const shifts = query
    ? rows.filter((s) =>
        `${s.staff?.firstName ?? ""} ${s.staff?.lastName ?? ""} ${s.client.firstName} ${s.client.lastName}`
          .toLowerCase()
          .includes(query),
      )
    : rows;

  const pendingCount = shifts.filter((s) => s.approval === "PENDING").length;

  // The page is two things at once: a queue to work through, and a history to
  // look things up in. They were one undifferentiated list, so the handful of
  // rows that needed a decision were indistinguishable from months of settled
  // ones. Split them, and break the history into months.
  type Row = (typeof shifts)[number];
  type Entry =
    | { kind: "header"; key: string; title: string; note: string; queue: boolean }
    | { kind: "shift"; key: string; s: Row };

  const monthOf = (r: Row) =>
    r.start.toLocaleDateString("en-AU", {
      month: "long",
      year: "numeric",
      timeZone: tzForState(r.branch?.state ?? null),
    });

  const hoursOf = (list: Row[]) =>
    list.reduce((n, r) => n + netHoursOf(r), 0);

  const awaiting = shifts.filter((r) => r.approval === "PENDING");
  const settled = shifts.filter((r) => r.approval !== "PENDING");

  const entries: Entry[] = [];
  if (awaiting.length > 0) {
    entries.push({
      kind: "header",
      key: "queue",
      title: "Waiting for you to approve",
      note: `${awaiting.length} shift${awaiting.length === 1 ? "" : "s"} · ${hoursOf(awaiting).toFixed(2)} h`,
      queue: true,
    });
    for (const r of awaiting) entries.push({ kind: "shift", key: r.id, s: r });
  }

  let runningMonth = "";
  for (const r of settled) {
    const label = monthOf(r);
    if (label !== runningMonth) {
      runningMonth = label;
      const inMonth = settled.filter((x) => monthOf(x) === label);
      entries.push({
        kind: "header",
        key: `m-${label}`,
        title: label,
        note: `${inMonth.length} shift${inMonth.length === 1 ? "" : "s"} · ${hoursOf(inMonth).toFixed(2)} h paid`,
        queue: false,
      });
    }
    entries.push({ kind: "shift", key: r.id, s: r });
  }

  // Month dropdown — the last 18 months.
  const nowD = new Date();
  const monthOptions = Array.from({ length: 18 }, (_, i) => {
    const d = new Date(nowD.getFullYear(), nowD.getMonth() - i, 1);
    return {
      val: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleDateString("en-AU", { month: "long", year: "numeric" }),
    };
  });
  const hasFilter = !!(query || from || to || month || client || staff || branch);

  // Dropdown options for the participant / worker filters.
  const [clientOptions, staffOptions, branchOptions] = await Promise.all([
    prisma.client.findMany({
      where: { tenantId: tenant.id, ...opsWhere(scope) },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    prisma.staff.findMany({
      where: { tenantId: tenant.id, ...opsWhere(scope) },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    // Only the branches this account is allowed to look at, so the dropdown
    // can never offer a branch whose shifts would then come back empty.
    prisma.branch.findMany({
      where: { tenantId: tenant.id, ...visibleBranchWhere(scope) },
      select: { id: true, name: true, state: true },
      orderBy: { name: "asc" },
    }),
  ]);

  // Public holidays covering the listed shifts. A holiday pays a different
  // rate, so it belongs on the timesheet the approver is looking at, not just
  // in the pay run afterwards.
  const holidayRows = await prisma.publicHoliday.findMany({
    where: { tenantId: tenant.id },
    select: { date: true, name: true, state: true, branchId: true },
  });
  /** The holiday for a shift, if its own state or the nation has one. */
  const holidayFor = (when: Date, state: string | null, branchId: string | null) => {
    const key = dateKeyInTz(when, tzForState(state));
    const hit = holidayRows.find(
      (h) =>
        h.date.toISOString().slice(0, 10) === key &&
        ((h.state == null && h.branchId == null) ||
          (state != null && h.state === state) ||
          (branchId != null && h.branchId === branchId)),
    );
    return hit?.name ?? null;
  };

  // Clock times the old edit form saved a day early (see lib/dayShift).
  const dayShifted = (
    await prisma.shift.findMany({
      where: { tenantId: tenant.id, clockInAt: { not: null }, clockOutAt: { not: null }, ...opsWhere(scope) },
      select: {
        id: true,
        start: true,
        end: true,
        clockInAt: true,
        clockOutAt: true,
        approvedEnd: true,
        approvedEndNote: true,
        approvedEndAt: true,
        approvedEndBy: true,
        staff: { select: { firstName: true, lastName: true } },
        client: { select: { firstName: true, lastName: true } },
      },
      orderBy: { start: "asc" },
    })
  ).filter(isDayShifted);

  // Trips saved shorter than their own GPS trail (see lib/tripRepair).
  const shortTrips = await findShortTrips(tenant.id, {
    branchIds: scope.all ? null : scope.ops,
  });

  // The shift-notes PDF inherits whatever the page is currently filtered to.
  const notesParams = new URLSearchParams();
  if (client) notesParams.set("client", client);
  if (staff) notesParams.set("staff", staff);
  if (month) notesParams.set("month", month);
  if (from) notesParams.set("from", from);
  if (to) notesParams.set("to", to);
  if (query) notesParams.set("q", query);
  if (branch) notesParams.set("branch", branch);
  const notesQs = notesParams.toString() ? `?${notesParams}` : "";
  // print=1 opens the print dialog with the on-screen version, for anyone who
  // wants to read it first. The download needs no printer at all.
  const notesPrintQs = `?${new URLSearchParams({
    ...Object.fromEntries(notesParams),
    print: "1",
  })}`;

  return (
    <div className="p-6 lg:p-8">
      <header className="mb-6 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f0edff] text-violet-600">
          <span className="material-symbols-rounded text-[24px]">receipt_long</span>
        </span>
        <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          Timesheets
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Completed shifts with actual clocked hours, breaks and mileage -{" "}
          <span className="font-semibold text-amber-700">
            {pendingCount} awaiting approval
          </span>
          .
        </p>
        {defaultedToThisMonth && (
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Showing{" "}
            <span className="font-medium text-[#44403c]">
              {new Date().toLocaleDateString("en-AU", {
                month: "long",
                year: "numeric",
              })}
            </span>
            . Anything waiting for approval is listed whatever month it is in.{" "}
            <a
              href="/timesheets?month=all"
              className="font-semibold text-[var(--brand)] underline"
            >
              Show every month
            </a>
          </p>
        )}
        </div>
      </header>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-[22px] border border-[#f6e4bd] bg-[#003146] p-4 text-white">
          <p className="text-xs font-semibold uppercase tracking-wide text-white/70">
            Awaiting approval
          </p>
          <p className="font-display text-4xl font-extrabold text-[#f0b429]">
            {pendingCount}
          </p>
        </div>
        <div className="rounded-[22px] border border-[#ddd5f7] bg-[#f0edff] p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Shifts shown
          </p>
          <p className="font-display text-4xl font-extrabold text-[var(--text-primary)]">
            {shifts.length}
          </p>
        </div>
      </div>

      <DayShiftRepair
        items={dayShifted.map((d) => ({
          id: d.id,
          label: `${fmtDate(d.start)} · ${d.staff ? `${d.staff.firstName} ${d.staff.lastName}` : "Unassigned"} · ${d.client.firstName} ${d.client.lastName}`,
        }))}
      />

      <TripRepair
        items={shortTrips.map((t) => ({
          id: t.id,
          label: `${fmtDate(t.shiftStart)} · ${t.worker} · ${t.client}: saved ${t.savedKm.toFixed(1)} km, GPS shows at least ${t.gpsKm.toFixed(1)} km`,
        }))}
      />

      <ManualShiftForm
        staff={staffOptions.map((x) => ({
          id: x.id,
          name: `${x.firstName} ${x.lastName}`,
        }))}
        clients={clientOptions.map((c) => ({
          id: c.id,
          name: `${c.firstName} ${c.lastName}`,
        }))}
      />

      {/* Filters */}
      <form className="mb-5 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs font-medium text-[#78716c]">Search name</label>
          <input
            name="q"
            defaultValue={q ?? ""}
            placeholder="Worker or participant…"
            className="mt-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#78716c]">Month</label>
          <select
            name="month"
            defaultValue={month ?? ""}
            className="mt-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]"
          >
            <option value="">This month</option>
            <option value="all">Every month</option>
            {monthOptions.map((m) => (
              <option key={m.val} value={m.val}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[#78716c]">From</label>
          <input type="date" name="from" defaultValue={from ?? ""} className="mt-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]" />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#78716c]">To</label>
          <input type="date" name="to" defaultValue={to ?? ""} className="mt-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]" />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#78716c]">
            Participant
          </label>
          <select
            name="client"
            defaultValue={client ?? ""}
            className="mt-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]"
          >
            <option value="">All participants</option>
            {clientOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.firstName} {c.lastName}
              </option>
            ))}
          </select>
        </div>
        {/* Only worth showing to someone who can see more than one branch.
            A Perth-only account would get a dropdown with one entry. */}
        {branchOptions.length > 1 && (
          <div>
            <label className="block text-xs font-medium text-[#78716c]">Branch</label>
            <select
              name="branch"
              defaultValue={branch ?? ""}
              className="mt-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]"
            >
              <option value="">All branches</option>
              {branchOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.state ? ` (${b.state})` : ""}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-xs font-medium text-[#78716c]">Worker</label>
          <select
            name="staff"
            defaultValue={staff ?? ""}
            className="mt-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]"
          >
            <option value="">All workers</option>
            {staffOptions.map((w) => (
              <option key={w.id} value={w.id}>
                {w.firstName} {w.lastName}
              </option>
            ))}
          </select>
        </div>
        <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90">
          Filter
        </button>
        {hasFilter && (
          <a href="/timesheets" className="rounded-2xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]">
            Clear
          </a>
        )}
        <a
          href={`/timesheets-doc/pdf${notesQs}`}
          className="flex items-center gap-2 rounded-2xl bg-[#003146] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90"
        >
          <span className="material-symbols-rounded text-[18px]">download</span>
          Download shift notes PDF
        </a>
        <a
          href={`/timesheets-doc/pdf${notesQs}${notesQs ? "&" : "?"}mode=hours`}
          className="flex items-center gap-2 rounded-2xl border border-[var(--brand)] px-4 py-2.5 text-sm font-semibold text-[var(--brand)] transition hover:bg-[#eaf2ff]"
        >
          <span className="material-symbols-rounded text-[18px]">schedule</span>
          Download hours only PDF
        </a>
        <a
          href={`/timesheets-doc${notesPrintQs}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--background)]"
        >
          <span className="material-symbols-rounded text-[18px]">visibility</span>
          View on screen
        </a>
      </form>

      <div className="space-y-2.5">
            {entries.map((entry) => {
              // A section heading, spanning the table. The queue gets the
              // amber treatment because it is the part with work in it.
              if (entry.kind === "header") {
                return (
                  <div
                    key={entry.key}
                    className={`mt-5 flex flex-wrap items-center gap-2 rounded-xl px-4 py-2.5 first:mt-0 ${
                      entry.queue
                        ? "border border-amber-200 bg-amber-50"
                        : "border border-[#e8e2d9] bg-[#faf6ef]"
                    }`}
                  >
                    {entry.queue && (
                      <span className="material-symbols-rounded text-[18px] text-amber-600">
                        pending_actions
                      </span>
                    )}
                    <span
                      className={`text-sm font-bold ${
                        entry.queue ? "text-amber-900" : "text-[#44403c]"
                      }`}
                    >
                      {entry.title}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        entry.queue ? "text-amber-700" : "text-[#78716c]"
                      }`}
                    >
                      {entry.note}
                    </span>
                  </div>
                );
              }

              const s = entry.s;
              return ((s) => {
              // What they actually clocked, vs what's payable. They differ
              // when a worker starts early or runs past the rostered end —
              // pay follows the roster at both ends (see paidWindowOf).
              const gross = grossHours(s.clockInAt, s.clockOutAt);
              const breakHrs = s.pauses.reduce(
                (sum, p) => sum + grossHours(p.startAt, p.endAt),
                0,
              );
              const net = netHoursOf(s);
              const clockedNet = Math.max(0, gross - breakHrs);
              // Minutes clocked past the rostered finish. Unpaid unless the
              // office authorises them (see setApprovedEnd).
              const holidayName = holidayFor(
                s.start,
                s.branch?.state ?? null,
                s.branchId,
              );
              const overrunMin =
                s.clockOutAt && s.clockOutAt > s.end
                  ? Math.round((s.clockOutAt.getTime() - s.end.getTime()) / 60000)
                  : 0;
              // Minutes clocked outside the rostered window at either end -
              // the signal that the rota, not the worker, is wrong.
              const beforeMin =
                s.clockInAt && s.clockInAt < s.start
                  ? Math.round((s.start.getTime() - s.clockInAt.getTime()) / 60000)
                  : 0;
              const outsideRosterMin = beforeMin + overrunMin;
              const paidExtraMin =
                s.approvedEnd && s.clockOutAt && s.approvedEnd > s.end
                  ? Math.round(
                      (Math.min(s.clockOutAt.getTime(), s.approvedEnd.getTime()) -
                        s.end.getTime()) /
                        60000,
                    )
                  : 0;
              const trimmed = clockedNet - net > 0.01;
              // Tracked trips, or the figure typed in for a manual entry -
              // the same rule pay uses.
              const km = kmOf(s);
              // A completed shift isn't payable until the worker adds notes.
              const needsNotes = !s.progressNote?.trim();

              // Build the data for the "View" detail card + map.
              const pt = (
                la: number | null,
                lo: number | null,
              ): LatLng | null =>
                la != null && lo != null ? { lat: la, lng: lo } : null;
              const center = pt(s.client.lat, s.client.lng);
              const clockIn = pt(s.clockInLat, s.clockInLng);
              const clockOut = pt(s.clockOutLat, s.clockOutLng);
              // Straight-line metres between two points, for judging whether a
              // trip ended back at the client or somewhere else (e.g. a worker's
              // own address), so paid travel can be checked as client-dedicated.
              const metresBetween = (a: LatLng, b: LatLng): number => {
                const R = 6371000;
                const dLat = ((b.lat - a.lat) * Math.PI) / 180;
                const dLng = ((b.lng - a.lng) * Math.PI) / 180;
                const la1 = (a.lat * Math.PI) / 180;
                const la2 = (b.lat * Math.PI) / 180;
                const h =
                  Math.sin(dLat / 2) ** 2 +
                  Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
                return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
              };
              const trips = s.transports.map((t) => {
                let path = t.points.map((p) => ({ lat: p.lat, lng: p.lng }));
                if (path.length === 0) {
                  // Fall back to start/end markers if no trail was recorded.
                  const a = pt(t.startLat, t.startLng);
                  const b = pt(t.endLat, t.endLng);
                  path = [a, b].filter(Boolean) as LatLng[];
                }
                return { purpose: t.purpose, km: t.km, path };
              });
              const hasMap =
                !!center ||
                !!clockIn ||
                !!clockOut ||
                trips.some((t) => t.path.length > 0);
              const clientRadiusM =
                (s.client.geofenceFt ?? DEFAULT_GEOFENCE_FT) / FT_PER_M;
              const detail: ShiftDetailData = {
                id: s.id,
                worker: s.staff
                  ? `${s.staff.firstName} ${s.staff.lastName}`
                  : "-",
                client: `${s.client.firstName} ${s.client.lastName}`,
                dateLabel: fmtDate(s.start),
                scheduledLabel: `${fmtTime(s.start)} - ${fmtTime(s.end)}`,
                clockInTime: s.clockInAt ? hmInTz(s.clockInAt, tzForState(s.branch?.state ?? null)) : "",
                clockOutTime: s.clockOutAt ? hmInTz(s.clockOutAt, tzForState(s.branch?.state ?? null)) : "",
                clockInLabel: s.clockInAt ? fmtTime(s.clockInAt) : "-",
                clockOutLabel: s.clockOutAt ? fmtTime(s.clockOutAt) : "-",
                netHours: net,
                clockedHours: clockedNet,
                breakHours: breakHrs,
                breaks: s.pauses
                  .filter((p) => p.endAt)
                  .map(
                    (p) => `${fmtTime(p.startAt)}-${fmtTime(p.endAt)}`,
                  ),
                totalKm: km,
                typedKm: s.mileageKm ?? null,
                attempts: s.clockAttempts.map((a) => ({
                  when: `${fmtDate(a.createdAt)} ${fmtTime(a.createdAt)}`,
                  kind: a.kind,
                  outcome: a.outcome,
                  message: a.message,
                  distanceFt:
                    a.distanceM != null ? Math.round(a.distanceM * FT_PER_M) : null,
                })),
                driving: (() => {
                  const speeds = s.transports
                    .flatMap((t) => t.points.map((p) => p.speedKmh))
                    .filter((v): v is number => v != null && v >= 0);
                  const events = s.transports.flatMap((t) =>
                    t.speedEvents.map((e) => ({
                      at: fmtTime(e.at),
                      speedKmh: Math.round(e.speedKmh),
                      limitKmh: e.limitKmh,
                      overByKmh: Math.round(e.overByKmh),
                      roadName: e.roadName,
                    })),
                  );
                  if (speeds.length === 0 && events.length === 0) return null;
                  // Judged across the whole shift's points: one throttled trip
                  // is enough to make the shift's speed figures untrustworthy.
                  const q = gpsQualityOf(s.transports.flatMap((t) => t.points));
                  return {
                    reliable: q.reliable,
                    unreliableReason: q.reason,
                    maxKmh: speeds.length ? Math.round(Math.max(...speeds)) : 0,
                    avgKmh: speeds.length
                      ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length)
                      : 0,
                    events,
                  };
                })(),
                note: s.progressNote ?? "",
                notesEdited: s.progressNoteEditedAt != null,
                handover: s.handoverNote
                  ? {
                      body: s.handoverNote,
                      ackBy: s.handoverAckByStaffId
                        ? (staffNames.get(s.handoverAckByStaffId) ?? null)
                        : null,
                      ackAt: s.handoverAckAt
                        ? `${fmtDate(s.handoverAckAt)} ${fmtTime(s.handoverAckAt)}`
                        : null,
                    }
                  : null,
                // Scanning the card is the strongest evidence of attendance
                // the app has, so it is said plainly rather than left for
                // someone to work out from the map.
                qrClock:
                  s.clockInQr || s.clockOutQr
                    ? {
                        clockedIn: s.clockInQr,
                        clockedOut: s.clockOutQr,
                        distanceFt:
                          s.clockInDistanceM != null
                            ? Math.round(s.clockInDistanceM * FT_PER_M)
                            : null,
                        syncedAt: s.offlineSyncedAt
                          ? `${fmtDate(s.offlineSyncedAt)} ${fmtTime(s.offlineSyncedAt)}`
                          : null,
                        driftMin:
                          s.clockDriftSec != null &&
                          Math.abs(s.clockDriftSec) > 300
                            ? Math.round(s.clockDriftSec / 60)
                            : null,
                        scans: s.qrScans.map((sc) => ({
                          kind: sc.kind,
                          at: `${fmtDate(sc.scannedAt)} ${fmtTime(sc.scannedAt)}`,
                          where:
                            sc.lat == null
                              ? null
                              : sc.distanceM == null
                                ? "position recorded"
                                : sc.distanceM <= clientRadiusM
                                  ? "at the home"
                                  : sc.distanceM < 1000
                                    ? `${Math.round(sc.distanceM)} m away`
                                    : `${(sc.distanceM / 1000).toFixed(1)} km away`,
                          noLocationReason: sc.noLocationReason,
                        })),
                        anyWithoutLocation: s.qrScans.some((sc) => sc.lat == null),
                        anyFarAway: s.qrScans.some(
                          (sc) => sc.distanceM != null && sc.distanceM > clientRadiusM,
                        ),
                      }
                    : null,
                manualEntry:
                  s.manualEntryBy && s.manualEntryAt
                    ? {
                        by: s.manualEntryBy,
                        at: `${fmtDate(s.manualEntryAt)} ${fmtTime(s.manualEntryAt)}`,
                        reason: s.manualEntryReason ?? "",
                      }
                    : null,
                clockedInByOffice: s.clockInByOffice,
                clockedOutByOffice: s.clockOutByOffice,
                // Shown whenever they started outside the radius, not only
                // when they claimed to be on site - a shift that genuinely
                // began elsewhere is the case worth reading.
                startedAway:
                  s.clockInDistanceM != null
                    ? {
                        distanceFt: Math.round(s.clockInDistanceM * FT_PER_M),
                        reason: s.clockInReason,
                        place: s.clockInPlace,
                        onSite: s.clockInOnSiteConfirmed,
                      }
                    : null,
                finishedAway:
                  s.clockOutReason && s.clockOutDistanceM != null
                    ? {
                        reason: s.clockOutReason,
                        distanceFt: Math.round(s.clockOutDistanceM * FT_PER_M),
                      }
                    : null,
                approval: s.approval,
                needsNotes,
                hasMap,
                center,
                radiusM: (s.client.geofenceFt ?? DEFAULT_GEOFENCE_FT) / FT_PER_M,
                clockIn,
                clockOut,
                trips,
                transports: s.transports.map((t) => {
                  const endPt = pt(t.endLat, t.endLng);
                  return {
                    id: t.id,
                    purpose: t.purpose,
                    km: t.km,
                    startLabel: t.startAt ? fmtTime(t.startAt) : null,
                    endLabel: t.endAt ? fmtTime(t.endAt) : null,
                    endAwayM:
                      center && endPt
                        ? Math.round(metresBetween(center, endPt))
                        : null,
                  };
                }),
                overrunMin,
                holidayName,
                outsideRosterMin,
                rosterStartTime: hmInTz(s.start, tzForState(s.branch?.state ?? null)),
                rosterEndTime: hmInTz(s.end, tzForState(s.branch?.state ?? null)),
                canEditRoster: adminLevel,
                rosterEdits: s.rosterEdits.map((e) => ({
                  by: e.byName,
                  at: fmtDate(e.createdAt),
                  from: `${fmtTime(e.fromStart)} - ${fmtTime(e.fromEnd)}`,
                  to: `${fmtTime(e.toStart)} - ${fmtTime(e.toEnd)}`,
                  reason: e.reason,
                  scope: e.scope,
                })),
                extraTime: s.approvedEnd
                  ? {
                      untilLabel: fmtTime(s.approvedEnd),
                      untilTime: hmInTz(
                        s.approvedEnd,
                        tzForState(s.branch?.state ?? null),
                      ),
                      by: s.approvedEndBy ?? "the office",
                      at: s.approvedEndAt ? fmtDate(s.approvedEndAt) : "",
                      note: s.approvedEndNote,
                      paidMin: paidExtraMin,
                    }
                  : null,
              };
              return (
                <div
                  key={s.id}
                  className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_10px_24px_-18px_rgba(28,25,23,0.2)] transition hover:border-[#d8d2ea] lg:flex-row lg:items-center"
                >
                  {/* Who: worker name, participant in a box, note */}
                  <div className="flex min-w-0 items-start gap-3 lg:w-[250px] lg:shrink-0">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-bold text-white">
                      {s.staff ? initials(s.staff.firstName, s.staff.lastName) : "—"}
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)]">
                        {s.staff
                          ? `${s.staff.firstName} ${s.staff.lastName}`
                          : "Unassigned"}
                      </div>
                      <span className="mt-1 inline-flex max-w-full items-center gap-1 rounded-lg bg-[var(--background)] px-2 py-0.5 text-xs font-medium text-[#57534e]">
                        <span
                          className="material-symbols-rounded text-[13px] leading-none"
                          style={{ fontVariationSettings: "'FILL' 0" }}
                        >
                          person
                        </span>
                        <span className="truncate">
                          {s.client.firstName} {s.client.lastName}
                        </span>
                      </span>
                      {s.progressNote && (
                        <div
                          className="mt-1 max-w-[230px] truncate text-xs text-[#a8a29e]"
                          title={s.progressNote}
                        >
                          “{s.progressNote}”
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Facts: date, clocked, worked, mileage */}
                  <div className="flex flex-1 flex-wrap items-start gap-x-6 gap-y-3">
                    <div className="min-w-[92px]">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Date
                      </div>
                      <div className="whitespace-nowrap text-sm text-[#44403c]">
                        {fmtDate(s.start)}
                      </div>
                      {holidayName && (
                        <div className="mt-0.5 inline-block rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                          {holidayName}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Clocked
                      </div>
                      {s.clockInAt ? (
                        <span className="mt-0.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-50 px-2.5 py-1 text-sm font-medium text-emerald-700">
                          <span
                            className="material-symbols-rounded text-[15px] leading-none"
                            style={{ fontVariationSettings: "'FILL' 0" }}
                          >
                            schedule
                          </span>
                          {fmtTime(s.clockInAt)}-
                          {s.clockOutAt ? fmtTime(s.clockOutAt) : "…"}
                        </span>
                      ) : (
                        <span className="text-sm text-[var(--text-muted)]">-</span>
                      )}
                    </div>

                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Worked
                      </div>
                      <div className="text-sm font-medium text-[#44403c]">
                        {net.toFixed(2)}h
                      </div>
                      {breakHrs > 0 && (
                        <div className="text-xs text-amber-600">
                          −{breakHrs.toFixed(2)}h break
                        </div>
                      )}
                      {trimmed && (
                        <div
                          className="text-xs text-[#a8a29e]"
                          title="Pay follows the rostered times unless the extra time is authorised."
                        >
                          clocked {clockedNet.toFixed(2)}h
                        </div>
                      )}
                      {outsideRosterMin > 5 && (
                        <div
                          className="text-xs text-sky-700"
                          title="Clocked outside the rostered window - open the shift to check the rota"
                        >
                          roster mismatch
                        </div>
                      )}
                      {overrunMin > 0 &&
                        (paidExtraMin > 0 ? (
                          <div className="text-xs text-emerald-700">
                            +{paidExtraMin}m authorised
                          </div>
                        ) : (
                          <div className="text-xs text-amber-600">
                            ran {overrunMin}m over, not paid
                          </div>
                        ))}
                    </div>

                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Mileage
                      </div>
                      {km > 0 ? (
                        <span className="mt-0.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-violet-50 px-2.5 py-1 text-sm font-medium text-violet-700">
                          <span
                            className="material-symbols-rounded text-[15px] leading-none"
                            style={{ fontVariationSettings: "'FILL' 0" }}
                          >
                            directions_car
                          </span>
                          {km.toFixed(1)} km
                        </span>
                      ) : (
                        <span className="text-sm text-[var(--text-muted)]">-</span>
                      )}
                    </div>
                  </div>

                  {/* Status + actions */}
                  <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3 lg:w-auto lg:justify-end lg:border-t-0 lg:pt-0">
                    {needsNotes ? (
                      <span className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full bg-amber-100 px-3 text-xs font-semibold text-amber-700">
                        <span
                          className="material-symbols-rounded text-[13px] leading-none"
                          style={{ fontVariationSettings: "'FILL' 1" }}
                        >
                          warning
                        </span>
                        Notes pending
                      </span>
                    ) : (
                      <span
                        className={`inline-flex h-8 items-center whitespace-nowrap rounded-full px-3 text-xs font-medium ${approvalStyle[s.approval]}`}
                      >
                        {s.approval.toLowerCase()}
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      <ShiftDetail data={detail} />
                      {!needsNotes && s.approval === "PENDING" && (
                        <>
                          <form action={setApproval}>
                            <input type="hidden" name="shiftId" value={s.id} />
                            <input type="hidden" name="approval" value="APPROVED" />
                            <button className="inline-flex h-8 items-center rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white transition hover:bg-emerald-700">
                              Approve
                            </button>
                          </form>
                          <form action={setApproval}>
                            <input type="hidden" name="shiftId" value={s.id} />
                            <input type="hidden" name="approval" value="REJECTED" />
                            <button className="inline-flex h-8 items-center rounded-xl border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--background)]">
                              Reject
                            </button>
                          </form>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
              })(s);
            })}
            {shifts.length === 0 && (
              <div className="rounded-2xl border border-[var(--border)] bg-white px-5 py-10 text-center text-[var(--text-muted)]">
                No completed shifts yet. Once a worker clocks out, timesheets
                appear here.
              </div>
            )}
      </div>
    </div>
  );
}
