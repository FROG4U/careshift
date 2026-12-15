import Link from "next/link";
import { requireScope } from "@/lib/tenant";
import { opsWhere } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import { fmtTime, initials } from "@/lib/format";
import { todayActivity } from "@/lib/activity";

export default async function DashboardPage() {
  const { tenant, session, scope } = await requireScope();

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay);
  endOfDay.setDate(endOfDay.getDate() + 1);

  const [todayShifts, activity, pending] = await Promise.all([
    prisma.shift.findMany({
      where: {
        tenantId: tenant.id,
        start: { gte: startOfDay, lt: endOfDay },
        ...opsWhere(scope),
      },
      include: { client: true, staff: true },
      orderBy: { start: "asc" },
    }),
    todayActivity(tenant.id, scope.all ? null : scope.ops),
    prisma.shift.count({
      where: { tenantId: tenant.id, approval: "PENDING", status: "COMPLETED", ...opsWhere(scope) },
    }),
  ]);

  // ── Live operational figures, all from today's real shifts ──
  const onShift = todayShifts.filter((s) => s.status === "IN_PROGRESS");
  const clockedIn = onShift.length;
  const unfilled = todayShifts.filter((s) => !s.staffId).length;
  const now = Date.now();

  const stats = [
    {
      label: "Shifts today",
      value: todayShifts.length,
      href: "/schedule",
      icon: "calendar_today",
      iconBg: "bg-white",
      iconColor: "text-blue-600",
      tint: "bg-[#eaf2ff] border-[#d4e5ff]",
      dark: false,
    },
    {
      label: "Clocked in now",
      value: clockedIn,
      href: "/live",
      icon: "login",
      iconBg: "bg-white",
      iconColor: "text-emerald-600",
      tint: "bg-[#e9f9f0] border-[#cceedd]",
      dark: false,
    },
    {
      label: "Awaiting approval",
      value: pending,
      href: "/timesheets",
      icon: "pending_actions",
      iconBg: "bg-white",
      iconColor: "text-amber-600",
      tint: "bg-[#fff4e0] border-[#f6e4bd]",
      dark: false,
    },
    {
      // The figure that needs attention is lifted onto a dark tile, as in the
      // concept, so an empty roster hole stands out at a glance.
      label: "Unfilled shifts",
      value: unfilled,
      href: "/schedule",
      icon: "event_busy",
      iconBg: "bg-white/10",
      iconColor: "text-[#f0b429]",
      tint: "",
      dark: true,
    },
  ];

  const today = new Date().toLocaleDateString("en-AU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  // What the office still has to act on. Only non-empty rows are shown.
  const needs = [
    pending > 0 && {
      href: "/timesheets",
      icon: "receipt_long",
      tone: "text-amber-700 bg-amber-100",
      title: `${pending} timesheet${pending === 1 ? "" : "s"} to approve`,
      sub: "Completed shifts waiting on you",
    },
    unfilled > 0 && {
      href: "/schedule",
      icon: "event_busy",
      tone: "text-rose-700 bg-rose-100",
      title: `${unfilled} shift${unfilled === 1 ? "" : "s"} unfilled today`,
      sub: "Still need a worker assigned",
    },
  ].filter(Boolean) as {
    href: string;
    icon: string;
    tone: string;
    title: string;
    sub: string;
  }[];

  const cardBase =
    "rounded-[22px] bg-white border border-[var(--border)] shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]";

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto">

      {/* Page header */}
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[var(--text-muted)] mb-1">{today}</p>
          <h1 className="text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
            Today at a glance
          </h1>
          <p className="mt-1 text-[var(--text-secondary)]">
            Welcome back, {session.name.split(" ")[0]} 👋 Here&apos;s what&apos;s happening at{" "}
            <span className="font-semibold text-[var(--text-primary)]">{tenant.name}</span>.
          </p>
        </div>
        <Link
          href="/schedule"
          className="inline-flex items-center gap-2 rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:opacity-90"
        >
          <span className="material-symbols-rounded text-[18px]">add</span>
          New shift
        </Link>
      </header>

      {/* Stat tiles */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 mb-7">
        {stats.map((s) => (
          <Link
            key={s.label}
            href={s.href}
            className={`rounded-[22px] p-5 flex flex-col gap-3 transition active:scale-[0.99] ${
              s.dark
                ? "bg-[#003146] shadow-[0_14px_34px_-16px_rgba(0,49,70,0.6)]"
                : `border ${s.tint} shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)] card-hover`
            }`}
          >
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${s.iconBg}`}>
              <span
                className={`material-symbols-rounded text-[20px] ${s.iconColor}`}
                style={{ fontVariationSettings: "'FILL' 1, 'wght' 400" }}
              >
                {s.icon}
              </span>
            </div>
            <div>
              <div
                className={`text-4xl font-extrabold font-display ${
                  s.dark ? "text-white" : "text-[var(--text-primary)]"
                }`}
              >
                {s.value}
              </div>
              <div
                className={`mt-0.5 text-sm ${
                  s.dark ? "text-white/70" : "text-[var(--text-secondary)]"
                }`}
              >
                {s.label}
              </div>
            </div>
          </Link>
        ))}
      </div>

      {/* Main grid */}
      <div className="grid gap-6 lg:grid-cols-3">

        {/* Left: live now + today's schedule */}
        <div className="lg:col-span-2 flex flex-col gap-6">

          {/* On shift right now */}
          <section className={`${cardBase} overflow-hidden`}>
            <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <span
                  className="material-symbols-rounded text-[20px] text-emerald-500"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                >
                  radio_button_checked
                </span>
                <h2 className="font-bold text-[var(--text-primary)]">On shift right now</h2>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {clockedIn} live
              </span>
            </div>

            {onShift.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center px-6">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-[20px] bg-[var(--background)]">
                  <span className="material-symbols-rounded text-[28px] text-[var(--text-muted)]">
                    bedtime
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--text-secondary)]">No one is on shift right now</p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">Live shifts show here the moment a worker clocks in.</p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {onShift.map((shift) => {
                  const over = shift.end.getTime() < now;
                  return (
                    <li key={shift.id} className="flex items-center gap-4 px-5 py-3.5">
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                        style={{ background: "var(--brand)" }}
                        title={shift.staff ? `${shift.staff.firstName} ${shift.staff.lastName}` : ""}
                      >
                        {shift.staff ? initials(shift.staff.firstName, shift.staff.lastName) : "?"}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {shift.staff ? `${shift.staff.firstName} ${shift.staff.lastName}` : "Unassigned"}
                          <span className="text-[var(--text-muted)]"> → </span>
                          {shift.client.firstName} {shift.client.lastName}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {shift.address ?? "No address set"}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        {over ? (
                          <span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-700">
                            running over
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-[var(--text-secondary)]">
                            ends {fmtTime(shift.end)}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Today's schedule */}
          <section className={`${cardBase} overflow-hidden`}>
            <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <span
                  className="material-symbols-rounded text-[20px] text-[var(--brand)]"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                >
                  calendar_today
                </span>
                <h2 className="font-bold text-[var(--text-primary)]">Today&apos;s Schedule</h2>
              </div>
              <Link
                href="/schedule"
                className="text-sm font-semibold text-[var(--brand)] hover:opacity-70 transition"
              >
                View all →
              </Link>
            </div>

            {todayShifts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center px-6">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-[20px] bg-[var(--pastel-blue)]">
                  <span
                    className="material-symbols-rounded text-[28px] text-blue-500"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                  >
                    event_available
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--text-secondary)]">No shifts scheduled today</p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">Enjoy the quiet day!</p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {todayShifts.map((shift) => (
                  <li key={shift.id} className="flex items-center gap-4 px-5 py-3.5 hover:bg-[var(--background)] transition">
                    <div className="w-16 shrink-0 rounded-lg bg-[var(--pastel-blue)] px-2 py-1 text-center">
                      <span className="text-xs font-bold text-blue-700">{fmtTime(shift.start)}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {shift.client.firstName} {shift.client.lastName}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] truncate">
                        {shift.address ?? "No address set"}
                      </div>
                    </div>
                    {shift.staff ? (
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                        style={{ background: "var(--brand)" }}
                        title={`${shift.staff.firstName} ${shift.staff.lastName}`}
                      >
                        {initials(shift.staff.firstName, shift.staff.lastName)}
                      </div>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
                        Unassigned
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Right column */}
        <div className="flex flex-col gap-6">

          {/* Needs you */}
          <section className={`${cardBase} overflow-hidden`}>
            <div className="flex items-center gap-2 px-5 pt-5 pb-4 border-b border-[var(--border)]">
              <span
                className="material-symbols-rounded text-[20px] text-amber-500"
                style={{ fontVariationSettings: "'FILL' 1" }}
              >
                notifications_active
              </span>
              <h2 className="font-bold text-[var(--text-primary)]">Needs you</h2>
            </div>

            {needs.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center px-5">
                <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-[20px] bg-emerald-50">
                  <span
                    className="material-symbols-rounded text-[24px] text-emerald-500"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                  >
                    task_alt
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--text-secondary)]">You&apos;re all caught up</p>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">Nothing needs your attention right now.</p>
              </div>
            ) : (
              <>
                <ul className="divide-y divide-[var(--border)]">
                  {needs.map((n) => (
                    <li key={n.title}>
                      <Link
                        href={n.href}
                        className="flex items-center gap-3 px-5 py-3.5 hover:bg-[var(--background)] transition"
                      >
                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl ${n.tone}`}>
                          <span className="material-symbols-rounded text-[18px]">{n.icon}</span>
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[var(--text-primary)]">{n.title}</div>
                          <div className="text-xs text-[var(--text-muted)]">{n.sub}</div>
                        </div>
                        <span className="material-symbols-rounded text-[18px] text-[var(--text-muted)]">chevron_right</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="p-4">
                  <Link
                    href="/timesheets"
                    className="flex items-center justify-center gap-2 rounded-2xl bg-[#003146] px-4 py-3 text-sm font-bold text-white transition hover:opacity-90"
                  >
                    Open approvals
                  </Link>
                </div>
              </>
            )}
          </section>

          {/* Today's activity */}
          <section className={`${cardBase} overflow-hidden`}>
            <div className="flex items-center gap-2 px-5 pt-5 pb-4 border-b border-[var(--border)]">
              <span
                className="material-symbols-rounded text-[20px] text-[var(--brand)]"
                style={{ fontVariationSettings: "'FILL' 1" }}
              >
                bolt
              </span>
              <h2 className="font-bold text-[var(--text-primary)]">Today&apos;s Activity</h2>
            </div>

            {activity.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center px-5">
                <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-[20px] bg-[var(--background)]">
                  <span className="material-symbols-rounded text-[24px] text-[var(--text-muted)]">
                    hourglass_empty
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--text-secondary)]">No activity yet today</p>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">Clock-ins and updates show here.</p>
              </div>
            ) : (
              <ul className="max-h-[22rem] divide-y divide-[var(--border)] overflow-y-auto">
                {activity.map((a, i) => {
                  const toneColor: Record<string, string> = {
                    in: "text-emerald-600 bg-emerald-50",
                    out: "text-[#78716c] bg-[#f1ece3]",
                    accept: "text-blue-600 bg-blue-50",
                    swap: "text-violet-600 bg-violet-50",
                    leave: "text-amber-600 bg-amber-50",
                  };
                  return (
                    <li key={i} className="flex items-start gap-3 px-5 py-3">
                      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${toneColor[a.tone]}`}>
                        <span className="material-symbols-rounded text-[16px]">{a.icon}</span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm text-[var(--text-primary)]">
                          <span className="font-semibold">{a.who}</span>{" "}
                          <span className="text-[var(--text-secondary)]">{a.text}</span>
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">{fmtTime(a.at)}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Quick actions */}
          <section className={`${cardBase} p-5`}>
            <h2 className="font-bold text-[var(--text-primary)] mb-4">Quick Actions</h2>
            <div className="flex flex-col gap-2">
              {[
                { href: "/schedule", icon: "add_circle", label: "New shift", color: "text-blue-600" },
                { href: "/clients", icon: "person_add", label: "Add participant", color: "text-green-600" },
                { href: "/staff",   icon: "group_add",  label: "Add staff member", color: "text-purple-600" },
                { href: "/timesheets", icon: "check_circle", label: "Approve timesheets", color: "text-amber-600" },
              ].map((a) => (
                <Link
                  key={a.href}
                  href={a.href}
                  className="flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--background)] hover:text-[var(--text-primary)] transition"
                >
                  <span className={`material-symbols-rounded text-[18px] ${a.color}`}
                    style={{ fontVariationSettings: "'FILL' 1" }}>
                    {a.icon}
                  </span>
                  {a.label}
                </Link>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
