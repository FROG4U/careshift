"use server";

import { revalidatePath } from "next/cache";
import { requireScope } from "@/lib/tenant";
import { opsWhere } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import { isAdmin, isManager } from "@/lib/roles";
import {
  tzForState,
  zonedTimeToUtc,
  dateKeyInTz,
  hmInTz,
  addDaysInTz,
  fmtInTz,
} from "@/lib/timezone";
import { isDayShifted, DAY_MS } from "@/lib/dayShift";
import { repairShortTrips } from "@/lib/tripRepair";

export async function setApproval(formData: FormData) {
  const { tenant, scope } = await requireScope();
  const shiftId = String(formData.get("shiftId") ?? "");
  const approval = String(formData.get("approval") ?? "");
  if (!["APPROVED", "REJECTED", "PENDING"].includes(approval)) return;

  await prisma.shift.updateMany({
    where: { id: shiftId, tenantId: tenant.id, ...opsWhere(scope) },
    data: { approval },
  });

  revalidatePath("/timesheets");
  revalidatePath("/dashboard");
}

/**
 * Accept the time a worker stayed past the rostered finish, so it is paid.
 *
 * Approving a TIMESHEET only says the shift happened; pay still stops at the
 * rostered end, because the participant's plan funds those hours. This is the
 * separate decision the terms describe: the office checks why the shift ran
 * over and, where it was asked for or needed, authorises it. Only then does
 * the pay run include it.
 *
 * Authorising to the clock-out is the normal case. A custom end covers "stay
 * until the family arrived at 8, but they then forgot to clock out until 10".
 */
export async function setApprovedEnd(formData: FormData) {
  const { tenant, scope, session } = await requireScope();
  if (!isManager(session.role)) {
    return { error: "You don't have permission to authorise extra time." };
  }

  const shiftId = String(formData.get("shiftId") ?? "");
  const mode = String(formData.get("mode") ?? "clockout");
  const note = String(formData.get("note") ?? "").trim();

  const shift = await prisma.shift.findFirst({
    where: { id: shiftId, tenantId: tenant.id, ...opsWhere(scope) },
    include: { branch: { select: { state: true } } },
  });
  if (!shift) return { error: "That shift no longer exists." };

  if (mode === "clear") {
    await prisma.shift.update({
      where: { id: shift.id },
      data: {
        approvedEnd: null,
        approvedEndBy: null,
        approvedEndAt: null,
        approvedEndNote: null,
      },
    });
    revalidatePath("/timesheets");
    revalidatePath("/payroll");
    return { ok: true, cleared: true };
  }

  let end: Date | null = null;
  if (mode === "custom") {
    // A wall-clock time where the participant lives, on the shift's own day -
    // the same conversion the clock-time editor uses, for the same reason.
    const tz = tzForState(shift.branch?.state ?? null);
    const t = String(formData.get("until") ?? "").trim();
    if (!/^\d{2}:\d{2}$/.test(t)) return { error: "Give a time like 20:30." };
    end = zonedTimeToUtc(dateKeyInTz(shift.start, tz), t, tz);
    // A shift that runs past midnight authorises into the next day.
    if (end && end < shift.end) end = new Date(end.getTime() + DAY_MS);
  } else {
    end = shift.clockOutAt;
  }

  if (!end) return { error: "There is no clock-out to authorise." };
  if (end <= shift.end) {
    return { error: "That time is not past the rostered finish, so there is nothing to authorise." };
  }

  await prisma.shift.update({
    where: { id: shift.id },
    data: {
      approvedEnd: end,
      approvedEndBy: session.name,
      approvedEndAt: new Date(),
      approvedEndNote: note || null,
    },
  });

  revalidatePath("/timesheets");
  revalidatePath("/payroll");
  return { ok: true };
}

/**
 * Change a shift's ROSTERED times - the office correcting the rota.
 *
 * Separate from editing clock times, and admin only, because this is the
 * window pay is measured against: a shift rostered 10:30-12:30 that the
 * worker actually did 11:00-1:00 pays an hour and a half until someone fixes
 * the roster, and then pays two. Every change is written to ShiftRosterEdit
 * with who, when, from, to and why.
 *
 * `scope` answers "what on the rota do you want to update": this one shift,
 * or this and every future shift for the same participant that still has the
 * old times.
 */
export async function updateRosteredTimes(formData: FormData) {
  const { tenant, scope: branchScope, session } = await requireScope();
  if (!isAdmin(session.role)) {
    return { error: "Only an admin can change the rostered times." };
  }

  const shiftId = String(formData.get("shiftId") ?? "");
  const startHm = String(formData.get("start") ?? "").trim();
  const endHm = String(formData.get("end") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  const applyTo = String(formData.get("applyTo") ?? "ONE") === "SERIES" ? "SERIES" : "ONE";

  if (!/^\d{2}:\d{2}$/.test(startHm) || !/^\d{2}:\d{2}$/.test(endHm)) {
    return { error: "Give both times as HH:MM." };
  }

  const shift = await prisma.shift.findFirst({
    where: { id: shiftId, tenantId: tenant.id, ...opsWhere(branchScope) },
    include: { branch: { select: { state: true } } },
  });
  if (!shift) return { error: "That shift no longer exists." };

  const tz = tzForState(shift.branch?.state ?? null);

  /** Same wall-clock times, on that shift's own day, in its own zone. */
  const windowFor = (s: { start: Date; end: Date }) => {
    const dayKey = dateKeyInTz(s.start, tz);
    const newStart = zonedTimeToUtc(dayKey, startHm, tz);
    let newEnd = zonedTimeToUtc(dayKey, endHm, tz);
    // An end before the start is the next morning - a sleepover or a night
    // shift, not a mistake.
    if (newStart && newEnd && newEnd <= newStart) {
      newEnd = new Date(newEnd.getTime() + DAY_MS);
    }
    return { newStart, newEnd };
  };

  const { newStart, newEnd } = windowFor(shift);
  if (!newStart || !newEnd) return { error: "Those times didn't make sense." };
  if (
    newStart.getTime() === shift.start.getTime() &&
    newEnd.getTime() === shift.end.getTime()
  ) {
    return { error: "Those are already the rostered times." };
  }

  // The rest of the rota: same participant, same worker, same old times,
  // still to come. Past shifts are left alone - their pay is history.
  const series =
    applyTo === "SERIES"
      ? await prisma.shift.findMany({
          where: {
            tenantId: tenant.id,
            clientId: shift.clientId,
            staffId: shift.staffId,
            id: { not: shift.id },
            start: { gt: new Date() },
            status: { notIn: ["COMPLETED", "CANCELLED"] },
          },
          select: { id: true, start: true, end: true },
        })
      : [];

  const sameClockTime = series.filter((s) => {
    const key = `${hmInTz(s.start, tz)}-${hmInTz(s.end, tz)}`;
    return key === `${hmInTz(shift.start, tz)}-${hmInTz(shift.end, tz)}`;
  });

  const targets = [
    { id: shift.id, start: shift.start, end: shift.end },
    ...sameClockTime,
  ];

  // A moved shift must not land on top of another one for the same worker.
  for (const t of targets) {
    const w = windowFor(t);
    if (!w.newStart || !w.newEnd) continue;
    const clash = shift.staffId
      ? await prisma.shift.findFirst({
          where: {
            tenantId: tenant.id,
            staffId: shift.staffId,
            id: { notIn: targets.map((x) => x.id) },
            status: { not: "CANCELLED" },
            start: { lt: w.newEnd },
            end: { gt: w.newStart },
          },
          select: { start: true },
        })
      : null;
    if (clash) {
      return {
        error: `That would overlap another shift on ${fmtInTz(clash.start, tz, {
          day: "numeric",
          month: "short",
        })}.`,
      };
    }
  }

  await prisma.$transaction(
    targets.flatMap((t) => {
      const w = windowFor(t);
      if (!w.newStart || !w.newEnd) return [];
      return [
        prisma.shift.update({
          where: { id: t.id },
          data: { start: w.newStart, end: w.newEnd },
        }),
        prisma.shiftRosterEdit.create({
          data: {
            tenantId: tenant.id,
            shiftId: t.id,
            byId: session.id,
            byName: session.name,
            fromStart: t.start,
            fromEnd: t.end,
            toStart: w.newStart,
            toEnd: w.newEnd,
            reason: reason || null,
            scope: applyTo,
          },
        }),
      ];
    }),
  );

  revalidatePath("/timesheets");
  revalidatePath("/schedule");
  revalidatePath("/payroll");
  revalidatePath("/my-shifts");
  return { ok: true, changed: targets.length };
}

/** Admin edits a shift's clocked times, notes and per-trip mileage. */
export async function updateShiftDetail(formData: FormData) {
  const { tenant, scope } = await requireScope();
  const shiftId = String(formData.get("shiftId") ?? "");
  const shift = await prisma.shift.findFirst({
    where: { id: shiftId, tenantId: tenant.id, ...opsWhere(scope) },
    include: { transports: true, branch: { select: { state: true } } },
  });
  if (!shift) return;

  // Clock times are wall-clock times where the participant lives. This used to
  // take the shift's UTC date and parse the time in the server's zone, so any
  // shift starting before 10am Brisbane landed a day early - and saving this
  // form, even just to change the notes, zeroed that shift's paid hours.
  const tz = tzForState(shift.branch?.state ?? null);
  const dayKey = dateKeyInTz(shift.start, tz);

  // Only rewrite a clock time the admin actually changed. Round-tripping an
  // untouched value through HH:MM is how a formatting bug here silently
  // rewrote shifts nobody meant to edit.
  const edited = (field: string, current: Date | null) => {
    const t = String(formData.get(field) ?? "").trim();
    if (!/^\d{2}:\d{2}$/.test(t)) return current;
    if (current && hmInTz(current, tz) === t) return current;
    return zonedTimeToUtc(dayKey, t, tz) ?? current;
  };

  const clockInAt = edited("clockInTime", shift.clockInAt);
  let clockOutAt = edited("clockOutTime", shift.clockOutAt);
  // An overnight shift finishes the next day.
  if (
    clockOutAt !== shift.clockOutAt &&
    clockInAt &&
    clockOutAt &&
    clockOutAt <= clockInAt
  ) {
    clockOutAt = addDaysInTz(clockOutAt, 1, tz);
  }
  const note = String(formData.get("note") ?? "").trim() || null;

  await prisma.shift.update({
    where: { id: shift.id },
    data: {
      clockInAt: clockInAt ?? shift.clockInAt,
      clockOutAt: clockOutAt ?? shift.clockOutAt,
      progressNote: note,
    },
  });

  // Per-trip mileage overrides (km_<transportId>).
  for (const t of shift.transports) {
    const raw = formData.get(`km_${t.id}`);
    if (raw !== null) {
      const km = Number(String(raw));
      // The box shows the km to one decimal. Submitting it untouched must not
      // round the real figure, or mark a trip as corrected by hand.
      const unchanged = Math.abs(km - Number(t.km.toFixed(1))) < 0.001;
      if (!Number.isNaN(km) && km >= 0 && !unchanged) {
        await prisma.transport.update({
          where: { id: t.id },
          data: { km, kmEditedAt: new Date() },
        });
      }
    }
  }

  // Typed mileage - only used when there are no tracked trips (see kmOf).
  const typedRaw = formData.get("mileageKm");
  if (shift.transports.length === 0 && typedRaw !== null) {
    const t = String(typedRaw).trim();
    const km = t === "" ? null : Number(t);
    if (km === null || (Number.isFinite(km) && km >= 0)) {
      await prisma.shift.update({ where: { id: shift.id }, data: { mileageKm: km } });
    }
  }

  revalidatePath("/timesheets");
  revalidatePath("/payroll");
  revalidatePath("/dashboard");
}

/**
 * Add a completed shift by hand.
 *
 * For work that happened but was never clocked: a phone that died, a shift
 * covered at short notice and never rostered. Saved as COMPLETED and PENDING
 * approval, so it joins the normal timesheet queue rather than skipping it.
 *
 * The times are read in the PARTICIPANT'S branch timezone, not the server's.
 * `new Date("2026-10-10T09:00")` resolves against whatever zone the VPS is set
 * to (Australia/Brisbane) - fine today, an hour out for a Sydney shift the
 * moment NSW goes onto daylight saving.
 *
 * Who entered it and why is stored on the shift, so a timesheet reader can
 * always tell stated time from measured time.
 */
export async function createManualShift(formData: FormData) {
  const { tenant, session, scope } = await requireScope();
  if (!isManager(session.role)) return { error: "Managers only." };

  const staffId = String(formData.get("staffId") ?? "");
  const clientId = String(formData.get("clientId") ?? "");
  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endTime = String(formData.get("endTime") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  const kmRaw = String(formData.get("mileageKm") ?? "").trim();

  if (!staffId || !clientId || !date || !startTime || !endTime) {
    return { error: "Worker, participant, date and both times are required." };
  }
  if (!note) {
    return {
      error:
        "Shift notes are required. Without them the shift can't be approved or paid, which defeats the point of adding it.",
    };
  }
  if (!reason) return { error: "Say why this is being entered by hand." };

  const [staff, client] = await Promise.all([
    prisma.staff.findFirst({
      where: { id: staffId, tenantId: tenant.id, ...opsWhere(scope) },
      select: { id: true, firstName: true, lastName: true, branchId: true },
    }),
    prisma.client.findFirst({
      where: { id: clientId, tenantId: tenant.id, ...opsWhere(scope) },
      select: { id: true, branchId: true, branch: { select: { state: true } } },
    }),
  ]);
  if (!staff) return { error: "That worker no longer exists." };
  if (!client) return { error: "That participant no longer exists." };

  const tz = tzForState(client.branch?.state ?? null);
  const start = zonedTimeToUtc(date, startTime, tz);
  const end = zonedTimeToUtc(date, endTime, tz);
  if (!start || !end) return { error: "Check the date and times." };
  if (end <= start) return { error: "The finish time must be after the start." };

  const hours = (end.getTime() - start.getTime()) / 3_600_000;
  if (hours > 24) return { error: "That's longer than 24 hours. Check the times." };

  // Only hours actually worked can clash. A worker can do several shifts in a
  // day; what must never happen is the same hours being paid twice. So compare
  // against clocked time (or a shift they're clocked into right now), not
  // against roster entries nobody clocked into.
  const nearby = await prisma.shift.findMany({
    where: {
      tenantId: tenant.id,
      staffId: staff.id,
      status: { not: "CANCELLED" },
      OR: [
        { clockInAt: { lt: end }, clockOutAt: { gt: start } },
        { clockInAt: { lt: end }, clockOutAt: null },
        { clockInAt: null, start: { lt: end }, end: { gt: start } },
      ],
    },
    select: {
      id: true,
      start: true,
      end: true,
      status: true,
      clockInAt: true,
      clockOutAt: true,
      clientId: true,
      client: { select: { firstName: true, lastName: true } },
    },
  });
  const now = new Date();
  const workedClash = nearby.find((s) => {
    if (!s.clockInAt) return false;
    // Still clocked in: they're working until now, or the rostered end.
    const workedTo = s.clockOutAt ?? (s.end > now ? s.end : now);
    return s.clockInAt < end && workedTo > start;
  });
  // Still clocked into this same participant: this entry is what closes that
  // shift, usually because the worker's own clock-out never went through.
  // Refusing it left the office no way to stop a shift running all night.
  const openShift =
    workedClash && !workedClash.clockOutAt && workedClash.clientId === client.id
      ? workedClash
      : null;
  if (workedClash && !openShift) {
    const t = (d: Date) => fmtInTz(d, tz, { hour: "numeric", minute: "2-digit" });
    const from = workedClash.clockInAt!;
    const to = workedClash.clockOutAt;
    return {
      error: `${staff.firstName} already worked ${t(from)} - ${to ? t(to) : "now (still clocked in)"} with ${workedClash.client.firstName} ${workedClash.client.lastName} on ${fmtInTz(from, tz, { weekday: "short", day: "numeric", month: "short" })}, which overlaps these times. Change the times, or edit that timesheet instead, so the hours aren't paid twice.`,
    };
  }

  // The rostered shift for this participant that nobody clocked into - the
  // usual reason for a manual entry. The entry takes it over; left on the
  // roster it could still be clocked into later and paid a second time.
  const roster = nearby.find(
    (s) => !s.clockInAt && s.status === "SCHEDULED" && s.clientId === client.id,
  );

  const km = kmRaw ? Number(kmRaw) : null;
  if (km != null && (!Number.isFinite(km) || km < 0)) {
    return { error: "Mileage must be a number." };
  }

  const entry = {
      start,
      end,
      // The work is done, so it skips the publish/accept dance - but it still
      // goes through timesheet approval like any other shift.
      status: "COMPLETED",
      publishState: "ACCEPTED",
      approval: "PENDING",
      // Paid time is the overlap of clocked and rostered, so setting both to
      // the stated window pays exactly what was entered.
      clockInAt: start,
      clockOutAt: end,
      progressNote: note,
      mileageKm: km,
      manualEntryBy: session.name,
      manualEntryAt: new Date(),
      manualEntryReason: reason,
  };
  if (openShift) {
    await prisma.shiftPause.updateMany({
      where: { shiftId: openShift.id, endAt: null },
      data: { endAt: end },
    });
    await prisma.transport.updateMany({
      where: { shiftId: openShift.id, endAt: null },
      data: { endAt: end },
    });
    // Keep the rostered times: pay is the overlap of these hours and the roster.
    await prisma.shift.update({
      where: { id: openShift.id },
      data: { ...entry, start: openShift.start, end: openShift.end, overrunAlertedAt: new Date() },
    });
  } else if (roster) {
    await prisma.shift.update({ where: { id: roster.id }, data: entry });
  } else {
    await prisma.shift.create({
      data: {
        ...entry,
        tenantId: tenant.id,
        clientId: client.id,
        staffId: staff.id,
        branchId: client.branchId ?? staff.branchId ?? null,
      },
    });
  }

  revalidatePath("/timesheets");
  revalidatePath("/schedule");
  return {
    ok: true,
    worker: `${staff.firstName} ${staff.lastName}`,
    hours,
    replacedRoster: Boolean(roster) && !openShift,
    closedOpenShift: Boolean(openShift),
  };
}

/**
 * Move day-shifted clock times forward 24 hours. See lib/dayShift.
 *
 * Skips any shift inside a completed pay run: its paid figure is frozen, and
 * correcting the timesheet underneath it would leave the two disagreeing.
 */
export async function repairDayShiftedShifts(): Promise<{ fixed: number; skipped: number }> {
  const { tenant, session, scope } = await requireScope();
  if (!isManager(session.role)) return { fixed: 0, skipped: 0 };

  const [clocked, completedRuns] = await Promise.all([
    prisma.shift.findMany({
      where: { tenantId: tenant.id, clockInAt: { not: null }, clockOutAt: { not: null }, ...opsWhere(scope) },
      select: { id: true, start: true, end: true, clockInAt: true, clockOutAt: true, branchId: true },
    }),
    prisma.payrollPeriod.findMany({
      where: { tenantId: tenant.id, status: "APPROVED" },
      select: { branchId: true, startDate: true, endDate: true },
    }),
  ]);

  let fixed = 0;
  let skipped = 0;
  for (const s of clocked.filter(isDayShifted)) {
    const frozen = completedRuns.some(
      (r) =>
        (r.branchId === null || r.branchId === s.branchId) &&
        s.start >= r.startDate &&
        s.start <= r.endDate,
    );
    if (frozen) {
      skipped += 1;
      continue;
    }
    await prisma.shift.update({
      where: { id: s.id },
      data: {
        clockInAt: new Date(s.clockInAt!.getTime() + DAY_MS),
        clockOutAt: new Date(s.clockOutAt!.getTime() + DAY_MS),
      },
    });
    fixed += 1;
  }

  revalidatePath("/timesheets");
  revalidatePath("/payroll");
  return { fixed, skipped };
}

/** Recalculate trips saved shorter than their GPS trail. See lib/tripRepair. */
export async function repairTripMileage(): Promise<{
  fixed: number;
  skipped: number;
  kmAdded: number;
}> {
  const { tenant, session, scope } = await requireScope();
  if (!isManager(session.role)) return { fixed: 0, skipped: 0, kmAdded: 0 };
  const result = await repairShortTrips(tenant.id, scope.all ? null : scope.ops);
  revalidatePath("/timesheets");
  revalidatePath("/payroll");
  return result;
}

/**
 * Log a meeting or a block of non-participant paid hours that already
 * happened, straight from the timesheets page.
 *
 * Both are Duties, not Shifts - the same model the scheduled meetings use, so
 * there is exactly one place that pays non-visit time. Entered after the fact,
 * so the worker's attendance is recorded as attended; approval is the office's
 * call (the `approve` tick, on by default) since there is no clock to measure.
 *
 * `kind` MEETING | SUPERVISION | TRAINING is an online meeting and takes no
 * mileage. `kind` OTHER is "missing hours" - other paid time such as travel or
 * admin - and may carry mileage, paid at the worker's mileage rate.
 *
 * An approved manual addition always lands on the CURRENT payroll. If its date
 * already falls in the current open run it pays there; otherwise (a past date, a
 * gap between fortnights, or an older still-open run) it is stamped with a
 * payDate that pins it to the current run as back-pay (see above).
 */
export async function createManualDuty(formData: FormData) {
  const { tenant, session, scope } = await requireScope();
  if (!isManager(session.role)) return { error: "Managers only." };

  const staffId = String(formData.get("staffId") ?? "");
  const kindRaw = String(formData.get("kind") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endTime = String(formData.get("endTime") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  const kmRaw = String(formData.get("mileageKm") ?? "").trim();

  const KINDS = ["MEETING", "SUPERVISION", "TRAINING", "OTHER"];
  const kind = KINDS.includes(kindRaw) ? kindRaw : "MEETING";
  const isOther = kind === "OTHER";

  if (!staffId || !date || !startTime || !endTime) {
    return { error: "Worker, date and both times are required." };
  }
  if (!title) {
    return {
      error: isOther
        ? "Say what the hours were for."
        : "Give the meeting a title.",
    };
  }

  const staff = await prisma.staff.findFirst({
    where: { id: staffId, tenantId: tenant.id, ...opsWhere(scope) },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      branchId: true,
      branch: { select: { state: true } },
    },
  });
  if (!staff) return { error: "That worker no longer exists." };

  const tz = tzForState(staff.branch?.state ?? null);
  const start = zonedTimeToUtc(date, startTime, tz);
  const end = zonedTimeToUtc(date, endTime, tz);
  if (!start || !end) return { error: "Check the date and times." };
  if (end <= start) return { error: "The finish time must be after the start." };
  const hours = (end.getTime() - start.getTime()) / 3_600_000;
  if (hours > 24) return { error: "That's longer than 24 hours. Check the times." };

  // Mileage only applies to "missing hours". An online meeting has none.
  let km: number | null = null;
  if (isOther && kmRaw) {
    km = Number(kmRaw);
    if (!Number.isFinite(km) || km < 0) {
      return { error: "Mileage must be a number." };
    }
  }

  // "Approve now and send to payroll" - on by default. Unticked logs it for
  // someone to approve later (on the Schedule screen), the same as a meeting
  // nobody has confirmed attendance for yet.
  const approve = formData.get("approve") != null;

  // Rule: an approved manual addition always goes to the CURRENT payroll. If
  // the entry's own date already falls in the current open (draft) run, it pays
  // there naturally (payDate null). Otherwise - a past date, a gap between
  // fortnights, or an older still-open run - it is pinned into the current run
  // as back-pay, so it is never stranded on a date with no run. (See Duty.payDate.)
  let payDate: Date | null = null;
  if (staff.branchId) {
    // The current open run = the latest draft for this branch.
    const currentRun = await prisma.payrollPeriod.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: staff.branchId,
        status: "DRAFT",
      },
      orderBy: { startDate: "desc" },
      select: { startDate: true, endDate: true },
    });
    const inCurrent =
      currentRun != null &&
      start >= currentRun.startDate &&
      start <= currentRun.endDate;
    if (currentRun && !inCurrent) {
      // Pin it into the current run's window so that run sweeps it up.
      payDate = currentRun.startDate;
    } else if (!currentRun) {
      // No open run yet - stamp today so the next run created sweeps it up.
      payDate = new Date();
    }
  }

  await prisma.duty.create({
    data: {
      tenantId: tenant.id,
      branchId: staff.branchId ?? null,
      title,
      kind,
      start,
      end,
      payDate,
      notes: note || null,
      createdById: session.id,
      createdByName: session.name,
      attendees: {
        create: {
          tenantId: tenant.id,
          staffId: staff.id,
          // The work happened, so attendance is recorded as accepted. Approval
          // is the office's call: ticked (the default) pays it now; unticked
          // leaves it for someone to approve on the Schedule screen first.
          status: "ACCEPTED",
          respondedAt: new Date(),
          approval: approve ? "APPROVED" : "PENDING",
          approvedBy: approve ? session.name : null,
          approvedAt: approve ? new Date() : null,
          mileageKm: km,
        },
      },
    },
  });

  revalidatePath("/timesheets");
  revalidatePath("/schedule");
  return {
    ok: true,
    worker: `${staff.firstName} ${staff.lastName}`,
    hours,
    kind,
    approved: approve,
    backPay: payDate != null,
  };
}
