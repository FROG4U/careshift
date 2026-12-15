"use client";

import { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ShiftMap, type LatLng, type Trip } from "@/components/ShiftMap";
import {
  updateShiftDetail,
  setApproval,
  setApprovedEnd,
  updateRosteredTimes,
} from "./actions";

const ATTEMPT_LABELS: Record<string, string> = {
  REFUSED: "Refused",
  ASKED_WHERE: "Outside the radius, asked where they were",
  ERROR: "Failed (app or connection error)",
  NO_LOCATION: "No location from the phone",
};

export type ShiftDetailData = {
  id: string;
  worker: string;
  client: string;
  dateLabel: string;
  scheduledLabel: string;
  clockInTime: string;
  clockOutTime: string;
  clockInLabel: string;
  clockOutLabel: string;
  /** Paid time: the clocked window trimmed to the rostered one, less breaks. */
  netHours: number;
  /** Clock-out minus clock-in, less breaks - what they were actually there. */
  clockedHours: number;
  breakHours: number;
  breaks: string[];
  totalKm: number;
  /** Mileage typed in by hand (manual entries), used when there are no trips. */
  typedKm: number | null;
  /** Clock-ins/outs that didn't go through cleanly, oldest first. */
  attempts: {
    when: string;
    kind: string;
    outcome: string;
    message: string | null;
    distanceFt: number | null;
  }[];
  note: string;
  /** The worker changed their notes after first submitting them. */
  notesEdited: boolean;
  /** Passed to the next worker at clock-out, with who read it and when. */
  handover: { body: string; ackBy: string | null; ackAt: string | null } | null;
  /** Set only when they finished outside the participant's radius. */
  finishedAway: { reason: string; distanceFt: number } | null;
  /** Set only when they clocked in outside the participant's radius. */
  startedAway: {
    distanceFt: number;
    reason: string | null;
    place: string | null;
    /** True when they said the address was right and the phone was wrong. */
    onSite: boolean;
  } | null;
  /** Set when either clock came from scanning the card at the home. */
  qrClock: {
    clockedIn: boolean;
    clockedOut: boolean;
    /** How far from the home the scan was, where both positions are known. */
    distanceFt: number | null;
    /** Set when the scan was taken with no signal and sent later. */
    syncedAt: string | null;
    /** How far out the phone's clock was, in minutes. Null when it was fine. */
    driftMin: number | null;
    /** One line per scan, so a blank position cannot hide behind a total. */
    scans: {
      kind: string;
      at: string;
      /** "at the home" / "1.4 km away" / null when the phone gave no position. */
      where: string | null;
      /** The worker's own words when there was no position. */
      noLocationReason: string | null;
    }[];
    /** True when any scan came in without a position. */
    anyWithoutLocation: boolean;
    /** True when any scan was further out than the participant's radius. */
    anyFarAway: boolean;
  } | null;
  /** Set when the office entered this shift by hand rather than it being clocked. */
  manualEntry: { by: string; at: string; reason: string } | null;
  /** Set when the office clocked the worker in on their behalf. */
  clockedInByOffice: string | null;
  /** Set when the office ended the shift for the worker. */
  clockedOutByOffice: string | null;
  approval: string;
  /** Minutes clocked past the rostered finish. 0 when the shift didn't run over. */
  overrunMin: number;
  /** Set when the shift falls on a public holiday where the branch is. */
  holidayName: string | null;
  /** The rostered window as HH:MM, for the roster editor. */
  rosterStartTime: string;
  rosterEndTime: string;
  /** Minutes the worker clocked OUTSIDE the rostered window, either end. */
  outsideRosterMin: number;
  /** Admins only: changing the rota changes what is paid. */
  canEditRoster: boolean;
  /** Every change made to this shift's rostered times, newest first. */
  rosterEdits: {
    by: string;
    at: string;
    from: string;
    to: string;
    reason: string | null;
    scope: string;
  }[];
  /** Set once the office has authorised extra time past the rostered finish. */
  extraTime: {
    untilLabel: string;
    untilTime: string;
    by: string;
    at: string;
    note: string | null;
    paidMin: number;
  } | null;
  needsNotes: boolean;
  hasMap: boolean;
  center: LatLng | null;
  radiusM: number;
  clockIn: LatLng | null;
  clockOut: LatLng | null;
  trips: Trip[];
  transports: { id: string; purpose: string | null; km: number }[];
  driving: {
    /** False when the GPS trail is too sparse to judge speed at all. */
    reliable: boolean;
    unreliableReason: string | null;
    maxKmh: number;
    avgKmh: number;
    events: {
      at: string;
      speedKmh: number;
      limitKmh: number;
      overByKmh: number;
      roadName: string | null;
    }[];
  } | null;
};

const box =
  "mt-1 w-full rounded-2xl border border-[#e8e2d9] bg-white px-3 py-2.5 text-sm outline-none transition focus:border-[var(--brand)] focus:ring-2 focus:ring-blue-100";

const approvalStyle: Record<string, string> = {
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-emerald-50 text-emerald-700",
  REJECTED: "bg-red-50 text-red-700",
};

function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span
      className={`material-symbols-rounded leading-none ${className}`}
      style={{ fontVariationSettings: "'FILL' 0, 'wght' 400" }}
    >
      {name}
    </span>
  );
}

function initials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .filter(Boolean)
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function Stat({
  icon,
  label,
  value,
  accent,
  note,
}: {
  icon: string;
  label: string;
  value: string;
  accent: string;
  /** The working behind the figure, so nobody has to guess at it. */
  note?: string;
}) {
  return (
    <div className="rounded-[20px] border border-[#f1ece3] bg-[#faf6ef]/60 px-3.5 py-3">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#a8a29e]">
        <Icon name={icon} className={`text-[15px] ${accent}`} />
        {label}
      </div>
      <div className="mt-1 text-base font-bold text-[#292524]">{value}</div>
      {note && <div className="mt-0.5 text-[11px] text-[#78716c]">{note}</div>}
    </div>
  );
}

export function ShiftDetail({ data }: { data: ShiftDetailData }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [pending, startTx] = useTransition();
  // Which button is working, so it can say so and the others can't be pressed.
  const [busy, setBusy] = useState<"SAVE" | "APPROVED" | "REJECTED" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Approving used to submit a plain form: the panel stayed open and looked
  // exactly the same afterwards, so there was no way to tell whether it had
  // worked. Now the panel closes and the row behind it shows the new status.
  function run(what: "SAVE" | "APPROVED" | "REJECTED", send: () => Promise<unknown>) {
    setBusy(what);
    setError(null);
    startTx(async () => {
      try {
        await send();
        setOpen(false);
        router.refresh();
      } catch {
        // Stay open and say so: closing on a failure would look like success.
        setError("That didn't save. Check your connection and try again.");
      } finally {
        setBusy(null);
      }
    });
  }

  function approval(value: "APPROVED" | "REJECTED") {
    const fd = new FormData();
    fd.set("shiftId", data.id);
    fd.set("approval", value);
    run(value, () => setApproval(fd));
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg border border-[#e8e2d9] px-2.5 py-1 text-xs font-semibold text-[#57534e] transition hover:border-[#d6cec2] hover:bg-[#faf6ef]"
      >
        <Icon name="visibility" className="text-[15px]" />
        View
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#1c1917]/50 p-4 backdrop-blur-sm">
          <div className="my-8 w-full max-w-2xl overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-[#1c1917]/5">
            {/* Header */}
            <div className="bg-gradient-to-br from-[#faf6ef] to-white px-6 pb-5 pt-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#a8a29e]">
                    {data.dateLabel}
                  </div>
                  <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-[#1c1917]">
                    {data.client}
                  </h2>
                </div>
                <button
                  onClick={() => setOpen(false)}
                  aria-label="Close"
                  className="-mr-1.5 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#a8a29e] transition hover:bg-[#f1ece3] hover:text-[#57534e]"
                >
                  <Icon name="close" className="text-[18px]" />
                </button>
              </div>

              {/* Worker */}
              <div className="mt-3 flex items-center gap-3">
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]"
                  style={{ background: "var(--brand)" }}
                >
                  {initials(data.worker)}
                </div>
                <div className="leading-tight">
                  <div className="text-sm font-semibold text-[#1c1917]">
                    {data.worker}
                  </div>
                  <div className="text-xs text-[#a8a29e]">
                    Support worker · scheduled {data.scheduledLabel}
                  </div>
                </div>
                <span
                  className={`ml-auto rounded-full px-2.5 py-1 text-xs font-semibold ${
                    data.needsNotes
                      ? "bg-amber-50 text-amber-700"
                      : approvalStyle[data.approval]
                  }`}
                >
                  {data.needsNotes
                    ? "notes pending"
                    : data.approval.toLowerCase()}
                </span>
              </div>
            </div>

            <div className="space-y-5 px-6 pb-6">
              {/* Map */}
              {data.hasMap ? (
                <div>
                  <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#44403c]">
                    <Icon name="map" className="text-[18px] text-[var(--brand)]" />
                    Location &amp; travel
                  </div>
                  <div className="overflow-hidden rounded-[20px] ring-1 ring-[#e8e2d9]">
                    <ShiftMap
                      center={data.center}
                      radiusM={data.radiusM}
                      clockIn={data.clockIn}
                      clockOut={data.clockOut}
                      trips={data.trips}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#78716c]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
                      Clock in
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-red-600" />
                      Clock out
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-1 w-3.5 rounded bg-violet-600" />
                      Travel route
                    </span>
                  </div>
                </div>
              ) : (
                <div className="rounded-[20px] bg-[#faf6ef] px-4 py-4 text-center text-xs text-[#a8a29e]">
                  No GPS location captured for this shift.
                </div>
              )}

              {data.holidayName && (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5">
                  <p className="text-sm font-semibold text-rose-900">
                    Public holiday - {data.holidayName}
                  </p>
                  <p className="text-xs text-rose-800">
                    Paid at the public holiday rate for this worker&apos;s level.
                  </p>
                </div>
              )}

              {/* Stats */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <Stat
                  icon="schedule"
                  label="Paid"
                  value={`${data.netHours.toFixed(2)} h`}
                  accent="text-emerald-600"
                  note={
                    data.clockedHours > data.netHours + 0.01
                      ? `${data.clockedHours.toFixed(2)} h clocked`
                      : undefined
                  }
                />
                <Stat
                  icon="pause_circle"
                  label="Break"
                  value={
                    data.breakHours > 0 ? `${data.breakHours.toFixed(2)} h` : "-"
                  }
                  accent="text-amber-600"
                />
                <Stat
                  icon="directions_car"
                  label="Mileage"
                  value={data.totalKm > 0 ? `${data.totalKm.toFixed(1)} km` : "-"}
                  accent="text-violet-600"
                />
                <Stat
                  icon="timer"
                  label="Clocked"
                  value={`${data.clockInLabel}-${data.clockOutLabel}`}
                  accent="text-sky-600"
                  note={`rostered ${data.scheduledLabel}`}
                />
              </div>

              {data.breaks.length > 0 && (
                <div className="text-xs text-[#78716c]">
                  <span className="font-medium text-[#57534e]">Breaks:</span>{" "}
                  {data.breaks.join(", ")}
                </div>
              )}

              {/* Driving overview */}
              {data.driving && (
                <div className="rounded-[20px] border border-[#e8e2d9] p-4">
                  <div className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[#44403c]">
                    <Icon name="speed" className="text-[18px] text-[var(--brand)]" />
                    Driving overview
                  </div>
                  {!data.driving.reliable && (
                    <div className="mb-3 rounded-2xl border border-amber-200 bg-amber-50 p-3">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                        <Icon name="gps_off" className="text-[16px] text-amber-600" />
                        Speed can&apos;t be assessed for this trip
                      </div>
                      <p className="mt-1 text-xs text-amber-900">
                        {data.driving.unreliableReason}
                      </p>
                      <p className="mt-1 text-xs text-amber-800">
                        This is not a finding either way. Treat the figures
                        below as incomplete rather than as a clean record.
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-2xl bg-[#faf6ef] p-3 text-center">
                      <div className="text-lg font-bold text-[#1c1917]">
                        {data.driving.maxKmh || "-"}
                        <span className="text-xs font-medium text-[#a8a29e]"> km/h</span>
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-[#a8a29e]">
                        Top speed
                      </div>
                    </div>
                    <div className="rounded-2xl bg-[#faf6ef] p-3 text-center">
                      <div className="text-lg font-bold text-[#1c1917]">
                        {data.driving.avgKmh || "-"}
                        <span className="text-xs font-medium text-[#a8a29e]"> km/h</span>
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-[#a8a29e]">
                        Avg speed
                      </div>
                    </div>
                    <div
                      className={`rounded-2xl p-3 text-center ${
                        data.driving.events.length ? "bg-red-50" : "bg-emerald-50"
                      }`}
                    >
                      <div
                        className={`text-lg font-bold ${
                          data.driving.events.length ? "text-red-700" : "text-emerald-700"
                        }`}
                      >
                        {data.driving.events.length}
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-[#a8a29e]">
                        Over limit
                      </div>
                    </div>
                  </div>

                  {data.driving.events.length > 0 ? (
                    <ul className="mt-3 space-y-1.5">
                      {data.driving.events.map((e, i) => (
                        <li
                          key={i}
                          className="flex items-center justify-between rounded-lg bg-red-50 px-3 py-2 text-xs"
                        >
                          <span className="text-[#57534e]">
                            {e.at}
                            {e.roadName ? ` · ${e.roadName}` : ""}
                          </span>
                          <span className="font-semibold text-red-700">
                            {e.speedKmh} in a {e.limitKmh} zone (+{e.overByKmh})
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : data.driving.reliable ? (
                    <p className="mt-3 text-xs text-emerald-700">
                      No speeding recorded against known street limits. 👍
                    </p>
                  ) : (
                    <p className="mt-3 text-xs text-[#78716c]">
                      No speeding was detected, but with this little GPS data
                      that is not evidence of careful driving.
                    </p>
                  )}
                  <p className="mt-2 text-[10px] text-[#a8a29e]">
                    Limits from OpenStreetMap (best-effort); roads without limit
                    data aren&apos;t assessed.
                  </p>
                </div>
              )}

              {data.attempts.length > 0 && (
                <div className="rounded-[20px] border border-amber-200 bg-amber-50 p-4">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                    <Icon name="report" className="text-[16px] text-amber-600" />
                    Clock-in/out problems ({data.attempts.length})
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs text-amber-900">
                    {data.attempts.map((a, i) => (
                      <li key={i}>
                        <span className="font-semibold">
                          {a.when} · {a.kind === "OUT" ? "Clock-out" : "Clock-in"} ·{" "}
                          {ATTEMPT_LABELS[a.outcome] ?? a.outcome}
                        </span>
                        {a.distanceFt != null && ` · ${a.distanceFt} ft away`}
                        {a.message && <div className="text-amber-800">{a.message}</div>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Edit form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  run("SAVE", () => updateShiftDetail(fd));
                }}
                className="space-y-4 rounded-[20px] border border-[#e8e2d9] p-4"
              >
                <input type="hidden" name="shiftId" value={data.id} />
                <div className="flex items-center gap-1.5 text-sm font-semibold text-[#44403c]">
                  <Icon name="edit" className="text-[16px] text-[#a8a29e]" />
                  Edit shift
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-sm font-medium text-[#44403c]">
                    <span className="flex items-center gap-1">
                      <Icon name="login" className="text-[14px] text-emerald-600" />
                      Clock in
                    </span>
                    <input
                      type="time"
                      name="clockInTime"
                      defaultValue={data.clockInTime}
                      className={box}
                    />
                  </label>
                  <label className="text-sm font-medium text-[#44403c]">
                    <span className="flex items-center gap-1">
                      <Icon name="logout" className="text-[14px] text-red-600" />
                      Clock out
                    </span>
                    <input
                      type="time"
                      name="clockOutTime"
                      defaultValue={data.clockOutTime}
                      className={box}
                    />
                  </label>
                </div>

                {data.transports.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-[#a8a29e]">
                      Trip mileage
                    </div>
                    {data.transports.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center gap-3 rounded-2xl bg-[#faf6ef] px-3 py-2"
                      >
                        <Icon
                          name="directions_car"
                          className="text-[18px] text-violet-600"
                        />
                        <span className="flex-1 text-sm font-medium text-[#44403c]">
                          {t.purpose ?? "Trip"}
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          name={`km_${t.id}`}
                          defaultValue={t.km.toFixed(1)}
                          className="w-24 rounded-lg border border-[#e8e2d9] bg-white px-2 py-1 text-sm outline-none focus:border-[var(--brand)]"
                        />
                        <span className="text-xs text-[#a8a29e]">km</span>
                      </div>
                    ))}
                  </div>
                )}

                {data.transports.length === 0 && (
                  <label className="block text-sm font-medium text-[#44403c]">
                    <span className="flex items-center gap-1">
                      <Icon name="directions_car" className="text-[14px] text-violet-600" />
                      Mileage (km)
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      name="mileageKm"
                      defaultValue={data.typedKm ?? ""}
                      placeholder="0"
                      className={box}
                    />
                  </label>
                )}

                {data.qrClock && (
                  <div
                    className={`rounded-2xl border p-3 ${
                      data.qrClock.anyWithoutLocation || data.qrClock.anyFarAway
                        ? "border-amber-300 bg-amber-50"
                        : "border-emerald-200 bg-emerald-50"
                    }`}
                  >
                    <div className="flex items-center gap-1 text-sm font-medium text-[#44403c]">
                      <Icon
                        name={
                          data.qrClock.anyWithoutLocation || data.qrClock.anyFarAway
                            ? "warning"
                            : "qr_code_2"
                        }
                        className={`text-[16px] ${
                          data.qrClock.anyWithoutLocation || data.qrClock.anyFarAway
                            ? "text-amber-600"
                            : "text-emerald-600"
                        }`}
                      />
                      {data.qrClock.clockedIn && data.qrClock.clockedOut
                        ? "Both clocks by scanning the card"
                        : data.qrClock.clockedIn
                          ? "Clocked in by scanning the card"
                          : "Clocked out by scanning the card"}
                    </div>
                    <p className="mt-1 text-xs text-[#57534e]">
                      The card only exists at the participant&apos;s home, so a
                      scan of it places the worker there - as long as the phone
                      also said where it was.
                    </p>

                    {/* Scan by scan. A missing position is the only way this
                        can be faked, so it is never summarised away. */}
                    {data.qrClock.scans.length > 0 && (
                      <ul className="mt-2 space-y-1.5">
                        {data.qrClock.scans.map((sc, i) => (
                          <li key={i} className="text-xs">
                            <span className="font-semibold text-[#44403c]">
                              {sc.kind === "IN" ? "Scanned in" : "Scanned out"}
                            </span>{" "}
                            <span className="text-[#78716c]">{sc.at}</span>
                            {" - "}
                            {sc.where ? (
                              <span
                                className={
                                  sc.where === "at the home"
                                    ? "font-medium text-emerald-700"
                                    : "font-medium text-amber-700"
                                }
                              >
                                {sc.where}
                              </span>
                            ) : (
                              <span className="font-medium text-amber-700">
                                no location from the phone
                              </span>
                            )}
                            {sc.noLocationReason && (
                              <div className="text-[#57534e]">
                                They said: &ldquo;{sc.noLocationReason}&rdquo;
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {data.qrClock.anyWithoutLocation && (
                      <p className="mt-2 text-xs text-amber-900">
                        A scan with no position is the one that could have been
                        taken anywhere. Worth a word if it keeps happening with
                        the same person.
                      </p>
                    )}
                    {data.qrClock.syncedAt && (
                      <p className="mt-1 text-xs text-[#78716c]">
                        Taken with no signal and sent at {data.qrClock.syncedAt}.
                        The times above are the phone&apos;s own.
                        {data.qrClock.driftMin != null && (
                          <>
                            {" "}
                            That phone&apos;s clock was{" "}
                            {Math.abs(data.qrClock.driftMin)} min{" "}
                            {data.qrClock.driftMin > 0 ? "ahead of" : "behind"}{" "}
                            ours, so treat the minutes as approximate.
                          </>
                        )}
                      </p>
                    )}
                  </div>
                )}

                {data.manualEntry && (
                  <div className="rounded-2xl border border-violet-200 bg-violet-50 p-3">
                    <div className="flex items-center gap-1 text-sm font-medium text-[#44403c]">
                      <Icon name="post_add" className="text-[16px] text-violet-600" />
                      Entered by hand, not clocked
                    </div>
                    <p className="mt-1 text-sm text-[#292524]">
                      {data.manualEntry.reason}
                    </p>
                    <p className="mt-1 text-xs text-[#78716c]">
                      Added by {data.manualEntry.by} on {data.manualEntry.at}.
                      These hours were stated, not measured.
                    </p>
                  </div>
                )}

                {data.clockedInByOffice && (
                  <div className="rounded-2xl border border-violet-200 bg-violet-50 p-3">
                    <div className="flex items-center gap-1 text-sm font-medium text-[#44403c]">
                      <Icon name="pan_tool_alt" className="text-[16px] text-violet-600" />
                      Clocked in by the office
                    </div>
                    <p className="mt-1 text-xs text-[#78716c]">
                      {data.clockedInByOffice} started this shift on the
                      worker&apos;s behalf, so the start time was stated rather
                      than measured and no clock-in location was recorded.
                    </p>
                  </div>
                )}

                {data.clockedOutByOffice && (
                  <div className="rounded-2xl border border-violet-200 bg-violet-50 p-3">
                    <div className="flex items-center gap-1 text-sm font-medium text-[#44403c]">
                      <Icon name="pan_tool_alt" className="text-[16px] text-violet-600" />
                      Clocked out by the office
                    </div>
                    <p className="mt-1 text-xs text-[#78716c]">
                      {data.clockedOutByOffice} ended this shift on the
                      worker&apos;s behalf, so the finish time was stated rather
                      than measured and no clock-out location was recorded.
                    </p>
                  </div>
                )}

                {data.startedAway && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3">
                    <div className="flex items-center gap-1 text-sm font-medium text-[#44403c]">
                      <Icon name="my_location" className="text-[16px] text-amber-600" />
                      Clocked in {data.startedAway.distanceFt} ft away
                    </div>
                    {data.startedAway.reason && (
                      <p className="mt-1 text-sm text-[#292524]">
                        &ldquo;{data.startedAway.reason}&rdquo;
                      </p>
                    )}
                    {data.startedAway.place && (
                      <p className="mt-0.5 text-sm font-medium text-[#1c1917]">
                        Said they were at: {data.startedAway.place}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-[#78716c]">
                      {data.startedAway.onSite
                        ? "They said the address was right and the phone was wrong. Common indoors, worth a look only if it keeps happening."
                        : "Check the pin on the map above against what they said. The exact position is recorded either way."}
                    </p>
                  </div>
                )}

                {data.finishedAway && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3">
                    <div className="flex items-center gap-1 text-sm font-medium text-[#44403c]">
                      <Icon name="wrong_location" className="text-[16px] text-amber-600" />
                      Clocked out {data.finishedAway.distanceFt} ft away
                    </div>
                    <p className="mt-1 text-sm text-[#292524]">
                      {data.finishedAway.reason}
                    </p>
                  </div>
                )}

                {data.handover && (
                  <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3">
                    <div className="flex items-center gap-1 text-sm font-medium text-[#44403c]">
                      <Icon name="swap_horiz" className="text-[16px] text-sky-600" />
                      Handover to the next worker
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm text-[#292524]">
                      {data.handover.body}
                    </p>
                    <p className="mt-2 text-xs text-[#78716c]">
                      {data.handover.ackAt
                        ? `Read by ${data.handover.ackBy ?? "the next worker"} · ${data.handover.ackAt}`
                        : "Not yet read - the next worker sees this when they clock in."}
                    </p>
                  </div>
                )}

                <label className="block text-sm font-medium text-[#44403c]">
                  <span className="flex items-center gap-1">
                    <Icon name="edit_note" className="text-[16px] text-[#a8a29e]" />
                    Shift notes
                    {data.notesEdited && (
                      <span className="ml-1 rounded bg-[#f1ece3] px-1.5 py-0.5 text-[10px] font-medium text-[#78716c]">
                        edited by worker
                      </span>
                    )}
                    {data.needsNotes && (
                      <span className="ml-1 text-xs font-normal text-amber-600">
                        ⚠ required before this shift is payable
                      </span>
                    )}
                  </span>
                  <textarea
                    name="note"
                    rows={3}
                    defaultValue={data.note}
                    placeholder="Shift notes…"
                    className={box}
                  />
                </label>

                <button
                  disabled={pending}
                  className="w-full rounded-2xl bg-[var(--brand)] px-4 py-3 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:opacity-90 active:scale-[0.99] disabled:opacity-60"
                >
                  {busy === "SAVE" ? "Saving…" : "Save changes"}
                </button>
              </form>

              {error && (
                <p className="rounded-2xl bg-red-50 px-3 py-2.5 text-sm font-medium text-red-700">
                  {error}
                </p>
              )}

              {(data.outsideRosterMin > 5 || data.rosterEdits.length > 0) && (
                <RosterFix data={data} />
              )}

              {/* Time past the rostered finish - a separate decision from
                  approving the timesheet, because the participant's plan only
                  funds the rostered hours. */}
              {data.overrunMin > 0 && <ExtraTime data={data} />}

              {/* Approve / reject */}
              {!data.needsNotes && (
                <div className="flex gap-2.5">
                  <button
                    onClick={() => approval("APPROVED")}
                    disabled={pending}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                  >
                    <Icon name="check_circle" className="text-[18px]" />
                    {busy === "APPROVED" ? "Approving…" : "Approve shift"}
                  </button>
                  <button
                    onClick={() => approval("REJECTED")}
                    disabled={pending}
                    className="flex-1 rounded-2xl border border-[#e8e2d9] px-4 py-3 text-sm font-semibold text-[#57534e] transition hover:bg-[#faf6ef] disabled:opacity-60"
                  >
                    {busy === "REJECTED" ? "Rejecting…" : "Reject"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Authorising the time a worker stayed past the rostered finish.
 *
 * Kept separate from "Approve shift" on purpose: approving says the shift
 * happened, this says the company is paying for time the plan didn't fund.
 * Until someone presses it, the overrun is recorded but unpaid.
 */
function ExtraTime({ data }: { data: ShiftDetailData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [until, setUntil] = useState(data.clockOutTime);
  const [custom, setCustom] = useState(false);

  function send(mode: "clockout" | "custom" | "clear") {
    setError(null);
    const fd = new FormData();
    fd.set("shiftId", data.id);
    fd.set("mode", mode);
    fd.set("until", until);
    fd.set("note", note);
    start(async () => {
      const res = await setApprovedEnd(fd);
      if (res?.error) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  if (data.extraTime) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-3">
        <p className="text-sm font-semibold text-emerald-900">
          Extra time authorised to {data.extraTime.untilLabel}
        </p>
        <p className="mt-0.5 text-xs text-emerald-800">
          {data.extraTime.paidMin} minutes are paid on top of the rostered
          hours. Authorised by {data.extraTime.by}
          {data.extraTime.at ? ` on ${data.extraTime.at}` : ""}.
        </p>
        {data.extraTime.note && (
          <p className="mt-1 text-xs italic text-emerald-800">
            &ldquo;{data.extraTime.note}&rdquo;
          </p>
        )}
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <button
          onClick={() => send("clear")}
          disabled={pending}
          className="mt-2 text-xs font-semibold text-emerald-900 underline disabled:opacity-60"
        >
          {pending ? "Removing…" : "Remove the extra time"}
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3">
      <p className="text-sm font-semibold text-amber-900">
        Stayed {data.overrunMin} min past the rostered finish
      </p>
      <p className="mt-0.5 text-xs text-amber-800">
        Not paid. Pay it only where the participant asked for the extra support,
        or the worker could not safely leave. Check the shift notes first.
      </p>

      <label className="mt-2 block text-xs font-medium text-amber-900">
        Why (kept on the shift)
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. participant unwell, family arrived at 8"
          className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-[#292524] outline-none"
        />
      </label>

      {custom && (
        <label className="mt-2 block text-xs font-medium text-amber-900">
          Pay up to
          <input
            type="time"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
            className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-[#292524] outline-none"
          />
        </label>
      )}

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      <div className="mt-2.5 flex flex-wrap gap-2">
        <button
          onClick={() => send(custom ? "custom" : "clockout")}
          disabled={pending}
          className="rounded-lg bg-amber-700 px-3 py-2 text-xs font-bold text-white transition hover:bg-amber-800 disabled:opacity-60"
        >
          {pending
            ? "Saving…"
            : custom
              ? `Pay up to ${until}`
              : `Pay the extra ${data.overrunMin} min`}
        </button>
        <button
          onClick={() => setCustom((v) => !v)}
          disabled={pending}
          className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-900 disabled:opacity-60"
        >
          {custom ? "Use the clock-out" : "Pay to a different time"}
        </button>
      </div>
    </div>
  );
}

/**
 * Correcting the rota.
 *
 * A worker who clocks the right length of shift at the wrong time is usually
 * telling you the roster is wrong, not that they were late: the participant
 * wants 11 to 1, the rota says 10:30 to 12:30, and the worker loses pay at
 * both ends every visit. Only an admin can change it, the change is recorded
 * with a reason, and the pay run picks the new window up immediately.
 */
function RosterFix({ data }: { data: ShiftDetailData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    start: data.rosterStartTime,
    end: data.rosterEndTime,
    reason: "",
    applyTo: "ONE" as "ONE" | "SERIES",
  });

  function save() {
    setError(null);
    const fd = new FormData();
    fd.set("shiftId", data.id);
    fd.set("start", form.start);
    fd.set("end", form.end);
    fd.set("reason", form.reason);
    fd.set("applyTo", form.applyTo);
    start(async () => {
      const res = await updateRosteredTimes(fd);
      if (res?.error) {
        setError(res.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="rounded-2xl border border-sky-200 bg-sky-50 px-3.5 py-3">
      {data.outsideRosterMin > 5 && (
        <>
          <p className="text-sm font-semibold text-sky-900">
            Clocked {data.outsideRosterMin} min outside the rostered times
          </p>
          <p className="mt-0.5 text-xs text-sky-800">
            Rostered {data.scheduledLabel}, clocked {data.clockInLabel}-
            {data.clockOutLabel}. If the rota has the wrong times, fix it here
            and the pay follows.
          </p>
        </>
      )}

      {data.rosterEdits.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-sky-900">
          {data.rosterEdits.map((e, i) => (
            <li key={i}>
              <span className="font-semibold">{e.from}</span> changed to{" "}
              <span className="font-semibold">{e.to}</span> by {e.by}, {e.at}
              {e.scope === "SERIES" ? " (and future shifts)" : ""}
              {e.reason ? ` - "${e.reason}"` : ""}
            </li>
          ))}
        </ul>
      )}

      {!data.canEditRoster ? (
        <p className="mt-2 text-xs text-sky-800">
          An admin can correct the rostered times.
        </p>
      ) : !open ? (
        <button
          onClick={() => setOpen(true)}
          className="mt-2 rounded-lg bg-sky-700 px-3 py-2 text-xs font-bold text-white transition hover:bg-sky-800"
        >
          Change the rostered times
        </button>
      ) : (
        <div className="mt-2 space-y-2">
          <div className="flex gap-2">
            <label className="flex-1 text-xs font-medium text-sky-900">
              Rostered start
              <input
                type="time"
                value={form.start}
                onChange={(e) => setForm({ ...form, start: e.target.value })}
                className="mt-1 w-full rounded-lg border border-sky-300 bg-white px-3 py-2 text-sm text-[#292524]"
              />
            </label>
            <label className="flex-1 text-xs font-medium text-sky-900">
              Rostered finish
              <input
                type="time"
                value={form.end}
                onChange={(e) => setForm({ ...form, end: e.target.value })}
                className="mt-1 w-full rounded-lg border border-sky-300 bg-white px-3 py-2 text-sm text-[#292524]"
              />
            </label>
          </div>

          <label className="block text-xs font-medium text-sky-900">
            Why (kept on the record)
            <input
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder="e.g. rota was typed wrong, participant's time is 11 to 1"
              className="mt-1 w-full rounded-lg border border-sky-300 bg-white px-3 py-2 text-sm text-[#292524]"
            />
          </label>

          <fieldset className="rounded-lg border border-sky-200 bg-white px-3 py-2">
            <legend className="px-1 text-xs font-semibold text-sky-900">
              What on the rota do you want to update?
            </legend>
            {(
              [
                ["ONE", "Just this shift"],
                [
                  "SERIES",
                  "This shift and every future shift for this participant at these times",
                ],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className="flex items-start gap-2 py-1 text-xs text-[#44403c]"
              >
                <input
                  type="radio"
                  name="applyTo"
                  checked={form.applyTo === value}
                  onChange={() => setForm({ ...form, applyTo: value })}
                  className="mt-0.5"
                />
                {label}
              </label>
            ))}
          </fieldset>

          {error && <p className="text-xs text-red-600">{error}</p>}

          <div className="flex gap-2">
            <button
              onClick={save}
              disabled={pending}
              className="rounded-lg bg-sky-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-60"
            >
              {pending ? "Saving…" : "Update the rota"}
            </button>
            <button
              onClick={() => setOpen(false)}
              disabled={pending}
              className="rounded-lg border border-sky-300 px-3 py-2 text-xs font-semibold text-sky-900"
            >
              Cancel
            </button>
          </div>
          <p className="text-[11px] text-sky-800">
            Past shifts already paid are never touched by the series option.
          </p>
        </div>
      )}
    </div>
  );
}
