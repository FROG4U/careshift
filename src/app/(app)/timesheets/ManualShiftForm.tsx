"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createManualShift, createManualDuty } from "./actions";

const field =
  "mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--brand)]";
const labelCls = "block text-xs font-medium text-[var(--text-secondary)]";

type Kind = "SHIFT" | "MEETING" | "OTHER";

const TABS: { key: Kind; label: string; hint: string }[] = [
  {
    key: "SHIFT",
    label: "Shift",
    hint: "A participant visit that happened but was never clocked. Goes into the approval queue like any other shift, marked as entered by you.",
  },
  {
    key: "MEETING",
    label: "Meeting",
    hint: "A team meeting, supervision or training - paid work that isn't a participant visit. No travel, so no mileage. It's paid once you add it.",
  },
  {
    key: "OTHER",
    label: "Missing hours",
    hint: "Other paid time that isn't a participant visit - travel, admin, on-call. Add mileage if they drove. It's paid once you add it.",
  },
];

/**
 * Add work that happened but wasn't clocked - of three kinds.
 *
 * A participant Shift goes through createManualShift (the clocked path's
 * exception). A Meeting or Missing-hours block is non-participant paid time:
 * it becomes a Duty, the one model that pays non-visit work, so there is never
 * a second payroll path. Collapsed by default - clocking stays the norm.
 */
export function ManualShiftForm({
  staff,
  clients,
}: {
  staff: { id: string; name: string }[];
  clients: { id: string; name: string }[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("SHIFT");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function switchKind(k: Kind) {
    setKind(k);
    setError(null);
    setDone(null);
    formRef.current?.reset();
  }

  function submit(formData: FormData) {
    setError(null);
    setDone(null);
    startTransition(async () => {
      if (kind === "SHIFT") {
        const res = await createManualShift(formData);
        if (res?.error) return setError(res.error);
        setDone(
          `Added ${res?.hours?.toFixed(2)} h for ${res?.worker}. It's waiting for approval below.${res?.replacedRoster ? " It replaces the rostered shift that wasn't clocked into." : ""}${res?.closedOpenShift ? " It ends the shift they were still clocked into." : ""}`,
        );
      } else {
        formData.set(
          "kind",
          kind === "OTHER" ? "OTHER" : String(formData.get("meetingKind") ?? "MEETING"),
        );
        const res = await createManualDuty(formData);
        if (res?.error) return setError(res.error);
        const what = kind === "OTHER" ? "hours" : "meeting";
        const tail = !res?.approved
          ? "Saved - it's waiting to be approved on the Schedule screen before it's paid."
          : res?.backPay
            ? "Approved. That date's pay run is already done, so it'll be paid as back-pay in the current run."
            : "Approved and will be in the pay run for that date.";
        setDone(`Added ${res?.hours?.toFixed(2)} h of ${what} for ${res?.worker}. ${tail}`);
      }
      formRef.current?.reset();
      router.refresh();
    });
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mb-5 flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:bg-[var(--background)]"
      >
        <span className="material-symbols-rounded text-[18px] text-[var(--brand)]">
          post_add
        </span>
        Add manually
      </button>
    );
  }

  const tab = TABS.find((t) => t.key === kind)!;
  const showMileage = kind === "SHIFT" || kind === "OTHER";

  return (
    <div className="mb-5 rounded-[20px] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-sm font-bold text-[var(--text-primary)]">
          Add manually
        </h2>
        <button
          onClick={() => setOpen(false)}
          className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          Close
        </button>
      </div>

      {/* What are we adding? */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => switchKind(t.key)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
              kind === t.key
                ? "text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]"
                : "border border-[var(--border)] bg-white text-[var(--text-secondary)] hover:bg-[var(--background)]"
            }`}
            style={kind === t.key ? { background: "var(--brand)" } : undefined}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-[var(--text-secondary)]">{tab.hint}</p>

      <form ref={formRef} action={submit} className="mt-4 space-y-4">
        {/* Worker + (participant OR meeting type OR what-for) */}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelCls}>
            Support worker
            <select name="staffId" required defaultValue="" className={field}>
              <option value="" disabled>
                Choose a worker
              </option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>

          {kind === "SHIFT" && (
            <label className={labelCls}>
              Participant
              <select name="clientId" required defaultValue="" className={field}>
                <option value="" disabled>
                  Choose a participant
                </option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {kind === "MEETING" && (
            <label className={labelCls}>
              Type
              <select name="meetingKind" defaultValue="MEETING" className={field}>
                <option value="MEETING">Meeting</option>
                <option value="SUPERVISION">Supervision</option>
                <option value="TRAINING">Training</option>
              </select>
            </label>
          )}

          {kind === "OTHER" && (
            <label className={labelCls}>
              What were the hours for?
              <input
                name="title"
                required
                maxLength={120}
                placeholder="e.g. Driving to head office, admin"
                className={field}
              />
            </label>
          )}
        </div>

        {/* A meeting needs a title of its own. */}
        {kind === "MEETING" && (
          <label className={labelCls}>
            What is it?
            <input
              name="title"
              required
              maxLength={120}
              placeholder="e.g. Monday team meeting"
              className={field}
            />
          </label>
        )}

        {/* Date / times / mileage */}
        <div className={`grid gap-4 ${showMileage ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
          <label className={labelCls}>
            Date
            <input type="date" name="date" required className={field} />
          </label>
          <label className={labelCls}>
            Start
            <input type="time" name="startTime" required className={field} />
          </label>
          <label className={labelCls}>
            Finish
            <input type="time" name="endTime" required className={field} />
          </label>
          {showMileage && (
            <label className={labelCls}>
              Mileage km
              <input
                type="number"
                name="mileageKm"
                min="0"
                step="0.1"
                placeholder="optional"
                className={field}
              />
            </label>
          )}
        </div>
        <p className="text-xs text-[var(--text-muted)]">
          {kind === "SHIFT"
            ? "Times are read in the participant's local time."
            : "Times are read in the worker's local time."}
        </p>

        {/* Why by hand - only a clocked shift has a clock to explain away. */}
        {kind === "SHIFT" && (
          <label className={labelCls}>
            Why is this being entered by hand?
            <input
              name="reason"
              required
              maxLength={200}
              placeholder="Phone battery died mid-shift"
              className={field}
            />
          </label>
        )}

        <label className={labelCls}>
          {kind === "SHIFT" ? "Shift notes" : "Notes"}
          <textarea
            name="note"
            required={kind === "SHIFT"}
            rows={3}
            placeholder={
              kind === "SHIFT"
                ? "What happened on the shift. Required, or it can't be approved or paid."
                : "Anything worth recording. Optional."
            }
            className={field}
          />
        </label>

        {kind !== "SHIFT" && (
          <label className="flex items-start gap-2.5 rounded-2xl bg-[var(--background)] px-3 py-2.5 text-sm text-[var(--text-primary)]">
            <input
              type="checkbox"
              name="approve"
              defaultChecked
              className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
            />
            <span>
              <span className="font-semibold">Approve now and send to payroll</span>
              <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                Leave ticked to pay it in the run for that date. Untick to just
                log it and approve it later on the Schedule screen.
              </span>
            </span>
          </label>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        {done && (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            {done}
          </p>
        )}

        <button
          disabled={pending}
          className="rounded-2xl px-5 py-2.5 text-sm font-bold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:opacity-90 disabled:opacity-60"
          style={{ background: "var(--brand)" }}
        >
          {pending
            ? "Adding…"
            : kind === "SHIFT"
              ? "Add shift"
              : kind === "MEETING"
                ? "Add meeting"
                : "Add hours"}
        </button>
      </form>
    </div>
  );
}
