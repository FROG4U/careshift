"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { assignShiftsToBranch } from "./actions";

/** Puts branchless shifts into a branch, so that branch's pay run covers them. */
export function AssignBranchForm({
  ids,
  branches,
}: {
  ids: string[];
  branches: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [branchId, setBranchId] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <select
        value={branchId}
        onChange={(e) => setBranchId(e.target.value)}
        className="rounded-2xl border border-[var(--border)] bg-white px-3 py-2 text-xs outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/15"
      >
        <option value="">Choose a branch</option>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <button
        disabled={!branchId || pending}
        onClick={() => {
          setError(null);
          start(async () => {
            const res = await assignShiftsToBranch(ids, branchId);
            if (res.error) {
              setError(res.error);
              return;
            }
            router.refresh();
          });
        }}
        className="rounded-2xl bg-[var(--brand)] px-4 py-2 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Assigning…" : `Assign ${ids.length} to this branch`}
      </button>
      {error && <span className="basis-full text-xs text-red-700">{error}</span>}
    </div>
  );
}
