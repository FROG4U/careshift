"use client";

import { useState } from "react";

/** A lightweight "Add" button that reveals a modal form. */
export function AddModal({
  label,
  title,
  children,
}: {
  label: string;
  title: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:opacity-90"
      >
        {label}
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#1c1917]/40 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="mt-12 w-full max-w-lg rounded-[20px] bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#1c1917]">{title}</h2>
              <button
                onClick={() => setOpen(false)}
                className="text-[#a8a29e] hover:text-[#57534e]"
              >
                ✕
              </button>
            </div>
            {children}
          </div>
        </div>
      )}
    </>
  );
}
