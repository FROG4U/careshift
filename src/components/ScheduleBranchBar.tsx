"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addScheduleBranch } from "@/app/(app)/schedule/actions";

export type BranchTab = { id: string; name: string };

export function ScheduleBranchBar({
  branches,
  selected,
  week,
  isAdmin,
}: {
  branches: BranchTab[];
  selected: string;
  week?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const href = (id: string) =>
    `/schedule?branch=${id}${week ? `&week=${week}` : ""}`;

  function create() {
    setErr(null);
    start(async () => {
      const res = await addScheduleBranch(name);
      if ("error" in res) {
        setErr(res.error);
        return;
      }
      setOpen(false);
      setName("");
      router.push(href(res.id));
    });
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {branches.map((b) => (
        <button
          key={b.id}
          onClick={() => router.push(href(b.id))}
          className={`rounded-full px-4 py-2 text-sm font-bold transition ${
            selected === b.id
              ? "bg-[#003146] text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]"
              : "border border-[var(--border)] bg-white text-[var(--text-secondary)] font-semibold hover:bg-[var(--background)]"
          }`}
        >
          {b.name}
        </button>
      ))}

      {isAdmin && (
        <button
          onClick={() => setOpen(true)}
          className="rounded-full border border-dashed border-[var(--brand)] px-4 py-2 text-sm font-semibold text-[var(--brand)] transition hover:bg-[var(--background)]"
        >
          + Add schedule
        </button>
      )}

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#1c1917]/40 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="mt-24 w-full max-w-sm rounded-[22px] bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                Add schedule
              </h2>
              <button
                onClick={() => setOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              >
                ✕
              </button>
            </div>
            <label className="block text-sm font-medium text-[var(--text-primary)]">
              Branch / location name
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && create()}
                placeholder="e.g. Perth CBD"
                className="mt-1 w-full rounded-2xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/15"
              />
            </label>
            {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
            <button
              onClick={create}
              disabled={pending || !name.trim()}
              className="mt-4 w-full rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
            >
              {pending ? "Saving…" : "Save & open schedule"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
