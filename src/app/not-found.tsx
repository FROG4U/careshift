import Link from "next/link";

/**
 * Shown for any page that genuinely doesn't exist.
 *
 * The default Next.js 404 is a bare dead end with no way back, which is how
 * a small routing slip turns into "the app is broken". This at least tells
 * someone what happened and gets them home in one tap.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--background,#faf8f5)] p-6">
      <div className="w-full max-w-sm rounded-[20px] border border-[#e8e2d9] bg-white p-7 text-center shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-[20px] bg-[#f1ece3]">
          <span className="material-symbols-rounded text-[24px] text-[#78716c]">
            help
          </span>
        </div>
        <h1 className="text-lg font-bold text-[#1c1917]">
          We couldn&apos;t find that page
        </h1>
        <p className="mt-1.5 text-sm text-[#78716c]">
          It may have been removed, or the link was out of date.
        </p>
        <Link
          href="/"
          className="mt-5 block w-full rounded-2xl bg-[var(--brand,#003146)] px-4 py-3 text-sm font-bold text-white"
        >
          Back to the app
        </Link>
      </div>
    </div>
  );
}
