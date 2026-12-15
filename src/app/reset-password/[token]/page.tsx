import Link from "next/link";
import { tokenIsValid } from "@/app/forgot-password/actions";
import { ResetForm } from "./ResetForm";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const valid = await tokenIsValid(token);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--background,#faf8f5)] p-6">
      <div className="w-full max-w-sm">
        <div className="rounded-[20px] border border-[#e8e2d9] bg-white p-7 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
          {valid ? (
            <>
              <h1 className="text-xl font-bold text-[#1c1917]">
                Choose a new password
              </h1>
              <p className="mt-1.5 text-sm text-[#78716c]">
                Pick something you&apos;ll remember — at least 8 characters.
              </p>
              <div className="mt-5">
                <ResetForm token={token} />
              </div>
            </>
          ) : (
            <>
              <h1 className="text-xl font-bold text-[#1c1917]">
                This link has expired
              </h1>
              <p className="mt-1.5 text-sm text-[#78716c]">
                Reset links work once and last an hour. Request a fresh one and
                we&apos;ll email it straight over.
              </p>
              <Link
                href="/forgot-password"
                className="mt-5 block w-full rounded-2xl bg-[var(--brand,#003146)] px-4 py-3 text-center text-base font-bold text-white"
              >
                Send a new link
              </Link>
            </>
          )}
        </div>

        <p className="mt-4 text-center text-sm text-[#78716c]">
          <Link href="/login" className="font-semibold text-[var(--brand,#003146)]">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
