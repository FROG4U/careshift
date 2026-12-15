"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reinstateAdmin } from "./actions";

/**
 * Admins whose access was revoked, and the way back.
 *
 * Without this they'd be invisible and permanently un-invitable: their user row
 * still exists, so a fresh invite to the same email is refused, and there was
 * nothing on screen explaining why.
 */
export function RemovedAdmins({
  admins,
}: {
  admins: { id: string; name: string; email: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (admins.length === 0) return null;

  function restore(userId: string) {
    setError(null);
    const fd = new FormData();
    fd.set("userId", userId);
    startTransition(async () => {
      const res = await reinstateAdmin(fd);
      if (res?.error) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <section className="mt-6 rounded-[22px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
      <h2 className="text-sm font-bold text-[#1c1917]">Removed admins</h2>
      <p className="mt-0.5 text-xs text-[#78716c]">
        They can&apos;t log in. Their messages and incident reports are still on
        the record, so restore the same account rather than sending a new
        invite.
      </p>

      {error && (
        <p className="mt-3 rounded-xl bg-rose-100 px-3 py-2 text-sm font-medium text-rose-700">
          {error}
        </p>
      )}

      <div className="mt-3 divide-y divide-[#e8e2d9]">
        {admins.map((u) => (
          <div
            key={u.id}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#d6cec2] text-xs font-bold text-white">
                {(u.name || u.email).slice(0, 2).toUpperCase()}
              </span>
              <div>
                <p className="text-sm font-semibold text-[#78716c]">{u.name}</p>
                <p className="text-xs text-[#a8a29e]">{u.email}</p>
              </div>
            </div>
            <button
              onClick={() => restore(u.id)}
              disabled={pending}
              className="rounded-2xl border border-[#d6cec2] px-4 py-2 text-xs font-semibold text-[#44403c] transition hover:bg-[#faf6ef] disabled:opacity-60"
            >
              {pending ? "Working…" : "Restore access"}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
