import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fmtDate } from "@/lib/format";
import { reliabilityOf } from "@/lib/reliability";
import { leaveTaken } from "@/lib/leave";
import { logoutAction } from "@/app/(app)/actions";
import { AvatarUpload } from "@/components/worker/AvatarUpload";
import { ReliabilityCard } from "@/components/worker/ReliabilityCard";

export default async function ProfilePage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.staffId) redirect("/dashboard");

  const account = await prisma.user.findUnique({
    where: { id: session.id },
    select: { status: true },
  });
  if (!account || account.status !== "APPROVED") redirect("/pending");

  const [tenant, staff, ratedShifts, lateNotices] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: session.tenantId } }),
    prisma.staff.findUnique({
      where: { id: session.staffId },
      include: { branch: true },
    }),
    prisma.shift.findMany({
      where: {
        tenantId: session.tenantId,
        staffId: session.staffId,
        status: "COMPLETED",
      },
      select: { start: true, end: true, clockInAt: true, clockOutAt: true },
    }),
    prisma.lateNotice.count({
      where: { tenantId: session.tenantId, staffId: session.staffId },
    }),
  ]);

  const cfg = {
    lateGraceMin: tenant?.lateGraceMin ?? 5,
    earlyFinishGraceMin: tenant?.earlyFinishGraceMin ?? 5,
    lateFinishGraceMin: tenant?.lateFinishGraceMin ?? 15,
    ratingGreenAt: tenant?.ratingGreenAt ?? 85,
    ratingAmberAt: tenant?.ratingAmberAt ?? 65,
    lateNoticePenalty: tenant?.lateNoticePenalty ?? 2,
  };
  const rating = reliabilityOf(ratedShifts, lateNotices, cfg);

  // Leave balance (only shown if the office has switched it on).
  const showLeave = !!tenant?.showLeaveBalance;
  const leave = showLeave
    ? await leaveTaken(session.tenantId, session.staffId, new Date().getFullYear())
    : null;

  const fullName = staff
    ? `${staff.firstName} ${staff.lastName}`
    : session.name;
  const initials = staff
    ? `${staff.firstName.charAt(0)}${staff.lastName.charAt(0)}`
    : session.name.charAt(0);

  return (
    <div className="space-y-4 p-4">
      {/* Identity card */}
      <section className="relative overflow-hidden rounded-[26px] border border-[var(--border)] bg-white p-6 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <div className="absolute inset-x-0 top-0 h-20 bg-[#eaf2ff]" />
        <div className="relative">
          <AvatarUpload photoUrl={staff?.photoUrl ?? null} initials={initials} />
          <h1 className="mt-3 font-display text-xl font-extrabold text-[var(--text-primary)]">{fullName}</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            {staff?.title || "Support Worker"}
            {staff?.branch ? ` · ${staff.branch.name}` : ""}
          </p>
          {staff?.employmentType && (
            <span className="mt-2 inline-block rounded-full bg-[#e9f9f0] px-3 py-1 text-xs font-bold text-emerald-700">
              {staff.employmentType.charAt(0) +
                staff.employmentType.slice(1).toLowerCase()}
            </span>
          )}
        </div>
      </section>

      {/* Reliability — same modern card + View popup as the Time Clock */}
      <ReliabilityCard
        score={rating.score}
        band={rating.band}
        total={rating.total}
        clean={rating.clean}
        lateStarts={rating.lateStarts}
        earlyFinishes={rating.earlyFinishes}
        stayedLate={rating.stayedLate}
        lateNotices={rating.lateNotices}
        avgLateMin={rating.avgLateMin}
        graceMin={cfg.lateGraceMin}
      />

      {/* Leave balance — only when the office has enabled it */}
      {showLeave && leave && (
        <section className="rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <h2 className="mb-3 font-bold text-[var(--text-primary)]">
            My leave ({new Date().getFullYear()})
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <LeaveBar
              label="Annual leave"
              taken={leave.annualTaken}
              total={tenant?.annualLeaveDays ?? 0}
            />
            <LeaveBar
              label="Sick leave"
              taken={leave.sickTaken}
              total={tenant?.sickLeaveDays ?? 0}
            />
          </div>
        </section>
      )}

      {/* Details */}
      <section className="overflow-hidden rounded-[22px] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <Row icon="mail" label="Email" value={staff?.email || session.email} />
        {staff?.phone && <Row icon="call" label="Mobile" value={staff.phone} />}
        {staff?.clearanceExpiry && (
          <Row
            icon="verified_user"
            label={staff.clearanceType || "Clearance"}
            value={`Expires ${fmtDate(staff.clearanceExpiry)}`}
          />
        )}
      </section>

      {/* Quick links */}
      <section className="overflow-hidden rounded-[22px] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <LinkRow href="/my-shifts/summary" icon="schedule" label="My hours & mileage" />
        <LinkRow href="/install" icon="install_mobile" label="Get the app on my phone" />
      </section>

      {/* Sign out */}
      <form action={logoutAction}>
        <button className="flex w-full items-center justify-center gap-2 rounded-[22px] border border-rose-200 bg-white py-3.5 text-sm font-bold text-rose-600 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)] transition hover:bg-rose-50">
          <span className="material-symbols-rounded text-[20px]">logout</span>
          Sign out
        </button>
      </form>
    </div>
  );
}

function Row({
  icon,
  label,
  value,
}: {
  icon: string;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3.5 last:border-0">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#eaf2ff] text-[#2a6f8a]">
        <span className="material-symbols-rounded text-[18px]">{icon}</span>
      </span>
      <div className="min-w-0">
        <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
          {label}
        </div>
        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">{value}</div>
      </div>
    </div>
  );
}

function LeaveBar({
  label,
  taken,
  total,
}: {
  label: string;
  taken: number;
  total: number;
}) {
  const remaining = Math.max(0, total - taken);
  const pct = total > 0 ? Math.min(100, (taken / total) * 100) : 0;
  return (
    <div className="rounded-2xl border border-[#d4e5ff] bg-[#eaf2ff] p-3">
      <div className="text-xs font-bold text-[var(--text-secondary)]">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="font-display text-2xl font-extrabold text-[var(--text-primary)]">{remaining}</span>
        <span className="text-xs text-[var(--text-muted)]">/ {total} left</span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/70">
        <div
          className="h-1.5 rounded-full"
          style={{ width: `${pct}%`, background: "var(--brand)" }}
        />
      </div>
      <div className="mt-1 text-[11px] text-[var(--text-muted)]">{taken} taken</div>
    </div>
  );
}

function LinkRow({
  href,
  icon,
  label,
}: {
  href: string;
  icon: string;
  label: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3.5 transition last:border-0 hover:bg-[#faf6ef]"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#e9f9f0] text-emerald-600">
        <span className="material-symbols-rounded text-[18px]">{icon}</span>
      </span>
      <span className="flex-1 text-sm font-semibold text-[var(--text-primary)]">{label}</span>
      <span className="material-symbols-rounded text-[20px] text-[var(--text-muted)]">chevron_right</span>
    </Link>
  );
}
