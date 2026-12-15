"use client";

import { useEffect, useState, useTransition } from "react";
import {
  clockIn,
  clockOut,
  startPause,
  endPause,
  startTransport,
  pingTransport,
  endTransport,
  reportClockProblem,
} from "@/app/my-shifts/actions";
import { CHECK_UPDATE_EVENT } from "@/components/UpdateWatcher";

const OTHER_REASON = "Something else";

/**
 * Why a worker might be starting away from the participant's home. Every one
 * is the shift genuinely beginning somewhere else, so every one asks for that
 * place. There is deliberately no "my phone is wrong" option: a worker at the
 * door with a bad signal steps outside and tries again. Kept short because
 * it's read one-handed.
 */
const START_REASONS = [
  "Picking the participant up from somewhere",
  "Meeting them somewhere else today",
  "Starting at an appointment or outing",
  OTHER_REASON,
];

/** Why a worker might legitimately finish away from the participant's home. */
const AWAY_REASONS = [
  "Dropped the participant somewhere else",
  "Finished at an appointment or outing",
  "Participant left with family or another service",
  OTHER_REASON,
];

type Coords = { lat: number; lng: number; speed: number | null } | null;

/** Why the phone gave no location, in words the office can act on. */
function geoErrorText(err: GeolocationPositionError | null) {
  if (!err) return "This phone or browser doesn't support location.";
  if (err.code === err.PERMISSION_DENIED) return "Location permission is turned off for PCG Shift Care.";
  if (err.code === err.POSITION_UNAVAILABLE) return "The phone couldn't work out where it is.";
  if (err.code === err.TIMEOUT) return "The phone took too long to find its location.";
  return err.message || "Unknown location error.";
}

function getLocation(): Promise<{ coords: Coords; error: string | null }> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) {
      return resolve({ coords: null, error: geoErrorText(null) });
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          coords: {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            // Device speed in m/s (null if unsupported); server → km/h.
            speed:
              pos.coords.speed != null && pos.coords.speed >= 0
                ? pos.coords.speed
                : null,
          },
          error: null,
        }),
      (err) => resolve({ coords: null, error: geoErrorText(err) }),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 },
    );
  });
}

/** Shown when a clock action fails before the server could answer. */
const FAILED_MESSAGE =
  "That didn't go through, so nothing was saved. Check your internet and try again. If it keeps happening, call the office - they can clock you in.";

function withCoords(
  shiftId: string,
  coords: Coords,
  extra?: Record<string, string>,
  geoError?: string | null,
) {
  const fd = new FormData();
  fd.set("shiftId", shiftId);
  if (!coords && geoError) fd.set("geoError", geoError);
  if (coords) {
    fd.set("lat", String(coords.lat));
    fd.set("lng", String(coords.lng));
    if (coords.speed != null) fd.set("speed", String(coords.speed));
  }
  for (const [k, v] of Object.entries(extra ?? {})) fd.set(k, v);
  return fd;
}

export type ShiftClockProps = {
  shiftId: string;
  status: string;
  paused: boolean;
  transportActive: boolean;
  transportKm: number;
  transportPurpose: string | null;
  note: string;
  /** Handover already written on this shift, if the worker started one. */
  handoverNote?: string | null;
  hero?: boolean;
  clockInIso?: string | null;
  /** If set, starting is blocked (e.g. overdue shift notes) and the reason shown. */
  blockedReason?: string | null;
  /** Participant + time, shown under the big action circle in hero mode. */
  participantName?: string;
  participantAddress?: string;
  whenLabel?: string;
};

/** Discard fixes worse than this (metres); they're noise, not position. */
const MAX_ACCURACY_M = 50;
/** Floor between server writes, so a burst of fixes doesn't flood it. */
const MIN_SEND_GAP_MS = 10_000;

function useElapsed(fromIso: string | null | undefined, active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  if (!fromIso) return "00:00:00";
  const ms = Math.max(0, now - new Date(fromIso).getTime());
  const s = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

export function ShiftClock(props: ShiftClockProps) {
  const [pending, startTx] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState(props.note);
  const [handover, setHandover] = useState(props.handoverNote ?? "");

  // Notes typed during a shift live only on the phone until clock-out. Keep a
  // copy in its storage so an app refresh, a crash or a flat battery doesn't
  // wipe them.
  const draftKey = `careshift:draft:${props.shiftId}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) ?? "null") as {
        note?: string;
        handover?: string;
      } | null;
      /* eslint-disable react-hooks/set-state-in-effect -- restoring a draft
         from storage, which only exists in the browser */
      if (saved?.note && !props.note) setNote(saved.note);
      if (saved?.handover && !props.handoverNote) setHandover(saved.handover);
      /* eslint-enable react-hooks/set-state-in-effect */
    } catch {
      /* storage unavailable */
    }
  }, [draftKey, props.note, props.handoverNote]);
  useEffect(() => {
    if (props.status !== "IN_PROGRESS") return;
    try {
      if (note || handover) localStorage.setItem(draftKey, JSON.stringify({ note, handover }));
    } catch {
      /* storage unavailable */
    }
  }, [draftKey, note, handover, props.status]);
  // Set when the server says they're finishing away from the participant's
  // home and wants a reason before it will record the clock-out.
  const [awayPrompt, setAwayPrompt] = useState<{
    distanceFt: number;
    clientName: string;
  } | null>(null);
  const [awayReason, setAwayReason] = useState("");
  // Offered after a clock-in is refused for distance: they may be standing at
  // the door with a phone that can't tell.
  const [startPrompt, setStartPrompt] = useState<{
    distanceFt: number;
    clientName: string;
  } | null>(null);
  const [startReason, setStartReason] = useState("");
  const [startPlace, setStartPlace] = useState("");
  const [awayOther, setAwayOther] = useState("");
  const elapsed = useElapsed(
    props.clockInIso,
    props.status === "IN_PROGRESS" && !props.paused,
  );

  // Transport UI state (seeded from server, kept live on the client).
  const [transporting, setTransporting] = useState(props.transportActive);
  const [km, setKm] = useState(props.transportKm);
  const [purpose, setPurpose] = useState(props.transportPurpose ?? "");
  const [showTripForm, setShowTripForm] = useState(false);
  const [tripPurpose, setTripPurpose] = useState("");
  // Set when the app was closed or the screen locked mid-trip, so the worker
  // knows the gap is covered rather than wondering if the km are lost.
  const [trackingGap, setTrackingGap] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const busy = pending || locating;

  // While transporting, follow the phone's position and accumulate km on the
  // server.
  //
  // watchPosition, not setInterval: a timer is suspended when the screen locks
  // or the tab is hidden, which on real trips produced four GPS points across
  // eighteen minutes. watchPosition is still throttled in the background, but
  // it fires on movement rather than on a clock, so it recovers as soon as the
  // OS gives the page any time at all.
  useEffect(() => {
    if (!transporting) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    let cancelled = false;
    let lastSentAt = 0;
    let inFlight = false;

    const send = async (pos: GeolocationPosition) => {
      // A fix accurate to worse than this is noise — recording it as truth is
      // how a stationary phone ends up with a route and a speed.
      if (pos.coords.accuracy != null && pos.coords.accuracy > MAX_ACCURACY_M) return;
      // Don't flood the server when the OS delivers a burst of fixes.
      const now = Date.now();
      if (now - lastSentAt < MIN_SEND_GAP_MS) return;
      if (inFlight || cancelled) return;

      inFlight = true;
      lastSentAt = now;
      try {
        const res = await pingTransport(
          withCoords(props.shiftId, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            speed:
              pos.coords.speed != null && pos.coords.speed >= 0
                ? pos.coords.speed
                : null,
          }),
        );
        if (!cancelled && res && typeof res.km === "number") setKm(res.km);
      } catch {
        // Most often the app was updated while this page was open. Check, and
        // refresh if so, so tracking resumes instead of silently stopping.
        window.dispatchEvent(new Event(CHECK_UPDATE_EVENT));
      } finally {
        inFlight = false;
      }
    };

    const id = navigator.geolocation.watchPosition(send, () => {}, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30_000,
    });

    // Keep the screen on for the trip. A locked screen is what stops the
    // browser reporting location, and that is how drives went missing.
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
      try {
        if ("wakeLock" in navigator && document.visibilityState === "visible") {
          lock = await navigator.wakeLock.request("screen");
        }
      } catch {
        /* not supported or refused - tracking still works while open */
      }
    };
    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void acquire();
      } else {
        setTrackingGap(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(id);
      document.removeEventListener("visibilitychange", onVisibility);
      void lock?.release().catch(() => {});
    };
  }, [transporting, props.shiftId]);

  async function locate() {
    setLocating(true);
    const { coords: c, error: err } = await getLocation();
    setLocating(false);
    setGeoError(err);
    return { c, err };
  }

  function handle(
    fn: () => Promise<
      | {
          error?: string;
          ok?: boolean;
          needsReason?: boolean;
          needsStartReason?: boolean;
        }
      | void
    >,
    kind?: "IN" | "OUT",
  ) {
    setError(null);
    startTx(async () => {
      // Clock actions try three times before giving up. A single dropped
      // connection or database blip lost a clock-out and left a shift running
      // all night. Safe to repeat: the server ignores a second clock-in/out.
      const tries = kind ? 3 : 1;
      for (let attempt = 1; attempt <= tries; attempt++) {
        try {
          const res = await fn();
          if (res && "error" in res && res.error) setError(res.error);
          return;
        } catch (e) {
          if (attempt < tries) {
            await new Promise((r) => setTimeout(r, 2000 * attempt));
            continue;
          }
          setError(FAILED_MESSAGE);
          window.dispatchEvent(new Event(CHECK_UPDATE_EVENT));
          if (kind) {
            const fd = new FormData();
            fd.set("shiftId", props.shiftId);
            fd.set("kind", kind);
            fd.set("message", e instanceof Error ? e.message : String(e));
            reportClockProblem(fd).catch(() => {});
          }
        }
      }
    });
  }

  // --- COMPLETED ---
  if (props.status === "COMPLETED") {
    return (
      <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-center text-sm font-semibold text-emerald-700">
        ✓ Shift completed - sent to admin for approval
        {props.transportKm > 0 && (
          <div className="mt-0.5 text-xs font-normal text-emerald-600">
            {props.transportKm.toFixed(1)} km transport recorded
          </div>
        )}
      </div>
    );
  }

  // --- SCHEDULED (not started) ---
  if (props.status !== "IN_PROGRESS") {
    const blocked = props.blockedReason ?? null;
    const startIn = (declared?: { reason: string; place: string }) =>
      handle(async () => {
        const { c, err } = await locate();
        const res = await clockIn(
          withCoords(
            props.shiftId,
            c,
            declared
              ? { startReason: declared.reason, startPlace: declared.place }
              : {},
            err,
          ),
        );
        if (res && "needsStartReason" in res && res.needsStartReason) {
          // Not a refusal: ask where they are. The "move closer" text that
          // comes with it is for old app versions only.
          setStartPrompt({
            distanceFt: res.distanceFt,
            clientName: res.clientName,
          });
          return { needsStartReason: true };
        }
        setStartPrompt(null);
        return res;
      }, "IN");

    // Outside the radius. Two different situations land here: a phone reading
    // badly at the right address, and a shift that genuinely starts somewhere
    // else (a pickup from work). A pop-up, on every layout: it used to be an
    // inline panel that the big Start screen - the one workers use - never
    // rendered, so they only ever saw "move closer" and couldn't start.
    const startPromptModal = startPrompt ? (
      <StartAwayPrompt
        distanceFt={startPrompt.distanceFt}
        clientName={startPrompt.clientName}
        reason={startReason}
        onReason={setStartReason}
        place={startPlace}
        onPlace={setStartPlace}
        busy={busy}
        error={error}
        onSubmit={() => startIn({ reason: startReason, place: startPlace })}
        onCancel={() => {
          setStartPrompt(null);
          setStartReason("");
          setStartPlace("");
        }}
      />
    ) : null;

    if (props.hero) {
      return (
        <div className="flex flex-col items-center">
          <button
            onClick={() => startIn()}
            disabled={busy || !!blocked}
            className="flex h-36 w-36 flex-col items-center justify-center rounded-full text-white shadow-xl ring-4 ring-white transition active:scale-95 disabled:opacity-40"
            style={{
              background:
                "radial-gradient(circle at 30% 30%, var(--brand), color-mix(in srgb, var(--brand) 70%, #0891b2))",
            }}
          >
            <span className="material-symbols-rounded text-[40px]">
              {blocked ? "lock" : "play_arrow"}
            </span>
            <span className="text-base font-bold">
              {busy ? "…" : "Start"}
            </span>
          </button>
          <HeroName
            when={props.whenLabel}
            name={props.participantName}
            address={props.participantAddress}
          />
          {blocked && (
            <p className="mt-2 rounded-2xl bg-red-50 px-3 py-2 text-center text-sm font-medium text-red-600">
              {blocked}
            </p>
          )}
          {error && <p className="mt-2 text-center text-sm text-red-600">{error}</p>}
          {startPromptModal}
        </div>
      );
    }

    return (
      <div className="space-y-2">
        <button
          onClick={() => startIn()}
          disabled={busy || !!blocked}
          className="w-full rounded-2xl bg-[var(--brand)] px-4 py-3 text-base font-semibold text-white transition active:scale-[0.99] disabled:opacity-50"
        >
          {busy ? "Locating…" : blocked ? "Locked - notes overdue" : "Clock in"}
        </button>
        {blocked && (
          <p className="rounded-2xl bg-red-50 px-3 py-2 text-sm font-medium text-red-600">
            {blocked}
          </p>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {geoError && !error && (
          <p className="text-xs text-amber-700">
            {geoError} You can still clock in; turning location on keeps your
            record accurate.
          </p>
        )}
        {startPromptModal}
      </div>
    );
  }

  // --- IN_PROGRESS: transporting ---
  if (transporting) {
    return (
      <div className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50 p-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-violet-500">
              Transport in progress{purpose ? ` · ${purpose}` : ""}
            </div>
            <div className="text-2xl font-bold text-violet-700">
              {km.toFixed(1)} km
            </div>
            <div className="text-xs text-violet-600">
              Keep PCG Shift Care open on your screen until you arrive. Your screen
              will stay on while the trip is running.
            </div>
          </div>
          <span className="flex h-3 w-3">
            <span className="absolute inline-flex h-3 w-3 animate-ping rounded-full bg-violet-400 opacity-75" />
            <span className="inline-flex h-3 w-3 rounded-full bg-violet-500" />
          </span>
        </div>
        {trackingGap && (
          <p className="rounded-lg bg-white px-3 py-2 text-xs text-violet-800">
            PCG Shift Care was closed for part of this trip. That&apos;s OK - when you
            end the trip, the missing part is worked out along the roads.
          </p>
        )}
        <button
          onClick={() =>
            handle(async () => {
              const { c } = await locate();
              const res = await endTransport(withCoords(props.shiftId, c));
              if (res && "km" in res && typeof res.km === "number") setKm(res.km);
              setTransporting(false);
              setTrackingGap(false);
              return;
            })
          }
          disabled={busy}
          className="w-full rounded-2xl bg-violet-600 px-4 py-3 text-base font-semibold text-white transition active:scale-[0.99] disabled:opacity-60"
        >
          {busy ? "Saving…" : "End transport"}
        </button>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    );
  }

  // --- IN_PROGRESS: on break ---
  if (props.paused) {
    return (
      <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-3">
        <div className="text-center text-sm font-semibold text-amber-700">
          ⏸ On break - worked time is paused
        </div>
        <button
          onClick={() => handle(() => endPause(withCoords(props.shiftId, null)))}
          disabled={busy}
          className="w-full rounded-2xl bg-amber-500 px-4 py-3 text-base font-semibold text-white transition active:scale-[0.99] disabled:opacity-60"
        >
          {busy ? "…" : "Resume shift"}
        </button>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    );
  }

  // --- IN_PROGRESS: working (default) ---
  const endShift = (outReason?: string) =>
    handle(async () => {
      const { c, err } = await locate();
      const res = await clockOut(
        withCoords(
          props.shiftId,
          c,
          {
            note,
            handover,
            ...(outReason ? { outReason } : {}),
          },
          err,
        ),
      );
      // Finishing away from the participant's home: allowed, but say why.
      if (res && "needsReason" in res && res.needsReason) {
        setAwayPrompt({ distanceFt: res.distanceFt, clientName: res.clientName });
        return;
      }
      setAwayPrompt(null);
      if (res && "ok" in res && res.ok) {
        try {
          localStorage.removeItem(draftKey);
        } catch {
          /* storage unavailable */
        }
      }
      return res;
    }, "OUT");

  return (
    <div className="flex flex-col items-center">
      {props.hero && (
        <>
          <button
            onClick={() => endShift()}
            disabled={busy}
            className="flex h-36 w-36 flex-col items-center justify-center rounded-full bg-red-600 text-white shadow-xl ring-4 ring-white transition active:scale-95 disabled:opacity-60"
          >
            <span className="material-symbols-rounded text-[38px]">stop_circle</span>
            <span className="text-base font-bold">{busy ? "…" : "END"}</span>
          </button>
          <HeroName
            when={props.whenLabel}
            name={props.participantName}
            address={props.participantAddress}
          />
        </>
      )}

      <div className="mt-4 w-full space-y-2">
        {/* Live timer */}
        <div className="flex items-center justify-center gap-2 rounded-full bg-emerald-500 px-4 py-3 text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
          <span className="material-symbols-rounded text-[20px]">timer</span>
          <span className="font-mono text-lg font-bold tabular-nums">{elapsed}</span>
        </div>

        {/* Driving + Break */}
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setShowTripForm((v) => !v)}
            disabled={busy}
            className="flex items-center justify-center gap-2 rounded-full bg-violet-500 px-4 py-3 text-sm font-bold text-white transition active:scale-[0.99] disabled:opacity-60"
          >
            <span className="material-symbols-rounded text-[20px]">directions_car</span>
            Driving
          </button>
          <button
            onClick={() => handle(() => startPause(withCoords(props.shiftId, null)))}
            disabled={busy}
            className="flex items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-bold text-white transition active:scale-[0.99] disabled:opacity-60"
            style={{ background: "#9d2f6d" }}
          >
            <span className="material-symbols-rounded text-[20px]">local_cafe</span>
            Break
          </button>
        </div>

        {showTripForm && (
          <div className="space-y-2 rounded-2xl border border-violet-200 bg-violet-50 p-3">
            <input
              value={tripPurpose}
              onChange={(e) => setTripPurpose(e.target.value)}
              placeholder="Where to? e.g. Doctor, Shops"
              className="w-full rounded-lg border border-[#d6cec2] px-3 py-2 text-sm outline-none focus:border-violet-500"
            />
            <button
              onClick={() =>
                handle(async () => {
                  const { c } = await locate();
                  await startTransport(
                    withCoords(props.shiftId, c, { purpose: tripPurpose }),
                  );
                  setPurpose(tripPurpose);
                  setKm(0);
                  setShowTripForm(false);
                  setTransporting(true);
                  return;
                })
              }
              disabled={busy}
              className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? "Starting…" : "Start trip & track distance"}
            </button>
          </div>
        )}

        {/* Shift notes */}
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Shift notes… (required to be paid)"
          rows={2}
          className="w-full rounded-2xl border border-[#d6cec2] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-blue-100"
        />

        {/* Handover to the next worker. Optional - it must never stand between
            a worker and clocking out - but prompted here because this is the
            moment the shift is still fresh in mind. */}
        <div className="mt-3">
          <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[#57534e]">
            <span className="material-symbols-rounded text-[16px] text-[var(--brand)]">
              swap_horiz
            </span>
            Pass on to the next worker
            <span className="font-normal text-[#a8a29e]">(optional)</span>
          </label>
          <textarea
            value={handover}
            onChange={(e) => setHandover(e.target.value)}
            placeholder="Anything the next person should know before they arrive?"
            rows={2}
            className="w-full rounded-2xl border border-[#d6cec2] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-blue-100"
          />
          {handover.trim() && (
            <p className="mt-1 text-xs text-[#78716c]">
              The next worker with this participant must read this before they
              can start.
            </p>
          )}
        </div>
      </div>
      {/* Finishing away from the participant's home. Allowed - but recorded,
          with a reason, so the admin sees an explained event rather than an
          anomaly. Cancel leaves the shift running; nothing is lost. */}
      {awayPrompt && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-600">
              <span className="material-symbols-rounded text-[30px]">
                wrong_location
              </span>
            </div>
            <h2 className="text-center text-lg font-bold text-[#1c1917]">
              Finishing away from {awayPrompt.clientName}&apos;s place?
            </h2>
            <p className="mt-1 text-center text-sm text-[#78716c]">
              You&apos;re about {awayPrompt.distanceFt} ft away. That&apos;s
              fine - just tell us why so it&apos;s on the record.
            </p>

            <div className="mt-4 space-y-2">
              {AWAY_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setAwayReason(r)}
                  className={`w-full rounded-2xl border px-4 py-2.5 text-left text-sm font-medium transition ${
                    awayReason === r
                      ? "border-[var(--brand)] bg-[var(--brand)]/5 text-[#1c1917]"
                      : "border-[#d6cec2] text-[#44403c] hover:bg-[#faf6ef]"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            {awayReason === OTHER_REASON && (
              <textarea
                value={awayOther}
                onChange={(e) => setAwayOther(e.target.value)}
                rows={2}
                autoFocus
                placeholder="Where did you finish, and why?"
                className="mt-2 w-full rounded-2xl border border-[#d6cec2] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-blue-100"
              />
            )}

            <button
              type="button"
              disabled={
                busy ||
                !awayReason ||
                (awayReason === OTHER_REASON && !awayOther.trim())
              }
              onClick={() =>
                endShift(
                  awayReason === OTHER_REASON
                    ? `Other - ${awayOther.trim()}`
                    : awayReason,
                )
              }
              className="mt-5 w-full rounded-2xl px-4 py-3 text-sm font-bold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:opacity-90 disabled:opacity-50"
              style={{ background: "var(--brand)" }}
            >
              {busy ? "Finishing…" : "Clock out"}
            </button>
            <button
              type="button"
              onClick={() => setAwayPrompt(null)}
              className="mt-2 w-full rounded-2xl px-4 py-2.5 text-sm font-semibold text-[#78716c] transition hover:bg-[#faf6ef]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

/** Date/time + participant name + address shown under the big action circle. */
function HeroName({
  when,
  name,
  address,
}: {
  when?: string;
  name?: string;
  address?: string;
}) {
  if (!name) return null;
  return (
    <div className="mt-4 text-center">
      {when && (
        <div className="text-xs font-medium uppercase tracking-wide text-[#a8a29e]">
          {when}
        </div>
      )}
      <div className="text-2xl font-bold text-[#1c1917]">{name}</div>
      {address && (
        <div className="mt-1 flex items-center justify-center gap-1 text-sm text-[#78716c]">
          <span className="material-symbols-rounded text-[16px] text-red-500">location_on</span>
          {address}
        </div>
      )}
    </div>
  );
}

/**
 * "Where are you starting from?" - shown when a worker clocks in outside the
 * participant's radius. Exported on its own so it can be checked in isolation.
 */
export function StartAwayPrompt({
  distanceFt,
  clientName,
  reason,
  onReason,
  place,
  onPlace,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  distanceFt: number;
  clientName: string;
  reason: string;
  onReason: (r: string) => void;
  place: string;
  onPlace: (p: string) => void;
  busy: boolean;
  error: string | null;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const needsPlace = !!reason;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-4 sm:items-center">
      <div className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-6 text-left shadow-2xl">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-600">
          <span className="material-symbols-rounded text-[30px]">wrong_location</span>
        </div>
        <h2 className="text-center text-lg font-bold text-[#1c1917]">
          Starting away from {clientName}&apos;s place?
        </h2>
        <p className="mt-1 text-center text-sm text-[#78716c]">
          You&apos;re about {`${distanceFt.toLocaleString()} ft`} away. That&apos;s fine
          if the shift starts somewhere else today. Tell us where and you can
          start.
        </p>

        <div className="mt-4 space-y-2">
          {START_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onReason(r)}
              className={`w-full rounded-2xl border px-4 py-2.5 text-left text-sm font-medium transition ${
                reason === r
                  ? "border-[var(--brand)] bg-[var(--brand)]/5 text-[#1c1917]"
                  : "border-[#d6cec2] text-[#44403c] hover:bg-[#faf6ef]"
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        {needsPlace && (
          <label className="mt-3 block text-xs font-semibold text-[#44403c]">
            Where are you?
            <input
              value={place}
              onChange={(e) => onPlace(e.target.value)}
              placeholder="e.g. Shamon's work, 12 Smith St"
              className="mt-1 w-full rounded-2xl border border-[#d6cec2] px-3 py-2.5 text-sm font-normal outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-blue-100"
            />
          </label>
        )}

        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

        <button
          type="button"
          onClick={onSubmit}
          disabled={busy || !reason || (needsPlace && !place.trim())}
          className="mt-5 w-full rounded-2xl px-4 py-3 text-sm font-bold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:opacity-90 disabled:opacity-50"
          style={{ background: "var(--brand)" }}
        >
          {busy ? "Starting…" : "Clock me in"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="mt-2 w-full rounded-2xl px-4 py-2.5 text-sm font-semibold text-[#78716c] transition hover:bg-[#faf6ef]"
        >
          Cancel
        </button>
        <p className="mt-2 text-center text-[11px] text-[#a8a29e]">
          Your answer and your location are saved with the shift for the office.
        </p>
      </div>
    </div>
  );
}
