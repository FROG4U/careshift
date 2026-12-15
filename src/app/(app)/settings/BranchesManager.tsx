"use client";

import { useState } from "react";
import { createBranch, renameBranch, deleteBranch } from "./actions";
import { AU_STATES } from "@/lib/constants";
import { STATE_TZ_LABELS, tzForState } from "@/lib/timezone";

export type BranchRow = {
  id: string;
  name: string;
  state: string | null;
  /** Part of head office ("Whole of HQ" on admin profiles covers it). */
  hq: boolean;
  staff: number;
  clients: number;
};

const field =
  "rounded-2xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/15";

/** Human label for the branch's clock, e.g. "Brisbane time (AEST…)". */
function tzLabel(state: string | null) {
  if (!state) return null;
  return STATE_TZ_LABELS[state as keyof typeof STATE_TZ_LABELS] ?? tzForState(state);
}

/** Whether a branch belongs to head office or is run in its own right. */
function HqToggle({ defaultChecked = true }: { defaultChecked?: boolean }) {
  return (
    <label
      className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]"
      title="Untick for a branch run separately by its own manager, like Perth"
    >
      <input
        type="checkbox"
        name="hq"
        defaultChecked={defaultChecked}
        className="h-4 w-4 rounded border-[var(--border)] accent-[var(--brand)]"
      />
      Part of HQ
    </label>
  );
}

function StateSelect({
  defaultValue,
  className = "",
}: {
  defaultValue?: string | null;
  className?: string;
}) {
  return (
    <select
      name="state"
      defaultValue={defaultValue ?? ""}
      className={`${field} ${className}`}
    >
      <option value="">State…</option>
      {AU_STATES.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );
}

export function BranchesManager({ branches }: { branches: BranchRow[] }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const missingState = branches.some((b) => !b.state);

  return (
    <div className="max-w-lg rounded-[22px] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
      <h2 className="mb-1 font-semibold text-[var(--text-primary)]">Branches / locations</h2>
      <p className="mb-4 text-sm text-[var(--text-secondary)]">
        Each branch gets its own Schedule calendar. Assign workers and
        participants to a branch on their profiles. The state sets the branch&apos;s
        <strong> timezone and public holidays</strong> - which decide shift
        penalty rates, so it must be right.
      </p>
      <p className="mb-4 text-sm text-[var(--text-secondary)]">
        <strong>Part of HQ</strong> groups the branch under head office. Untick it
        for a branch run by its own manager, like Perth, then give that manager
        access to just their branch on the Admin page.
      </p>

      {missingState && (
        <p className="mb-4 rounded-2xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
          ⚠ A branch has no state set. Until you choose one it falls back to
          Brisbane time (AEST), which will pay the wrong penalty rates for
          branches in other states.
        </p>
      )}

      <ul className="mb-4 divide-y divide-[var(--border)]">
        {branches.map((b) => (
          <li key={b.id} className="flex items-center gap-3 py-2.5">
            {editingId === b.id ? (
              <form
                action={async (fd) => {
                  await renameBranch(fd);
                  setEditingId(null);
                }}
                className="flex flex-1 flex-wrap items-center gap-2"
              >
                <input type="hidden" name="id" value={b.id} />
                <input
                  name="name"
                  defaultValue={b.name}
                  autoFocus
                  className={`${field} flex-1`}
                />
                <StateSelect defaultValue={b.state} className="w-28" />
                <HqToggle defaultChecked={b.hq} />
                <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90">
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="text-sm text-[var(--text-muted)]"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <div className="flex-1">
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    {b.name}
                    {b.state && (
                      <span className="ml-2 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                        {b.state}
                      </span>
                    )}
                    <span
                      className={`ml-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                        b.hq ? "bg-[#003146]/10 text-[#003146]" : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      {b.hq ? "HQ" : "Separate branch"}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {b.staff} staff · {b.clients} participants
                    {tzLabel(b.state) ? ` · ${tzLabel(b.state)}` : " · no state set"}
                  </div>
                </div>
                <button
                  onClick={() => setEditingId(b.id)}
                  className="text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--brand)]"
                >
                  Edit
                </button>
                <form action={deleteBranch}>
                  <input type="hidden" name="id" value={b.id} />
                  <button className="text-sm font-medium text-[var(--text-muted)] hover:text-red-600">
                    Delete
                  </button>
                </form>
              </>
            )}
          </li>
        ))}
        {branches.length === 0 && (
          <li className="py-4 text-center text-sm text-[var(--text-muted)]">
            No branches yet. Add your first location below.
          </li>
        )}
      </ul>

      <form action={createBranch} className="flex flex-wrap items-center gap-2">
        <input
          name="name"
          required
          placeholder="New branch name (e.g. Joondalup)"
          className={`${field} flex-1`}
        />
        <StateSelect className="w-28" />
        <HqToggle />
        <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90">
          + Add branch
        </button>
      </form>
    </div>
  );
}
