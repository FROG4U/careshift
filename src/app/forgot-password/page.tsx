import Link from "next/link";
import { ForgotForm } from "./ForgotForm";

export default function ForgotPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--background,#faf8f5)] p-6">
      <div className="w-full max-w-sm">
        <div className="rounded-[20px] border border-[#e8e2d9] bg-white p-7 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
          <h1 className="text-xl font-bold text-[#1c1917]">
            Forgot your password?
          </h1>
          <p className="mt-1.5 text-sm text-[#78716c]">
            Enter the email address you sign in with and we&apos;ll send you a
            link to choose a new password.
          </p>

          <div className="mt-5">
            <ForgotForm />
          </div>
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
