"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useLiveCounts } from "@/lib/useLiveCounts";
import type { SidebarCounts } from "@/lib/sidebarCounts";

// The shape lives with the queries that fill it, so the two cannot drift.
export type { SidebarCounts };

type Item = {
  href: string;
  label: string;
  icon: string;
  badgeKey?: keyof SidebarCounts;
  managerOnly?: boolean;
  adminOnly?: boolean;
  superAdminOnly?: boolean;
  /** Needs pay access: head office, or a Finances tick (see lib/scope). */
  needsPayroll?: boolean;
  /** Needs participant charges: super admins, or a Finances tick. */
  needsCharges?: boolean;
  /** Company-wide screens a branch manager doesn't get. */
  headOfficeOnly?: boolean;

};

type Group = { title: string; items: Item[] };

const GROUPS: Group[] = [
  {
    title: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
      { href: "/schedule", label: "Schedule", icon: "calendar_month" },
    ],
  },
  {
    title: "People",
    items: [
      { href: "/clients", label: "Participants", icon: "people" },
      { href: "/staff", label: "Staff", icon: "badge" },
      { href: "/approvals", label: "Approvals", icon: "how_to_reg", badgeKey: "pendingApprovals", managerOnly: true },
    ],
  },
  {
    title: "Operations",
    items: [
      { href: "/live", label: "Live Shifts", icon: "sensors" },
      { href: "/timesheets", label: "Timesheets", icon: "receipt_long", badgeKey: "pendingTimesheets" },
      { href: "/swaps", label: "Shift Swaps", icon: "swap_horiz", badgeKey: "pendingSwaps" },
      { href: "/leave", label: "Availability", icon: "event_busy", badgeKey: "pendingLeave" },
      { href: "/incidents", label: "Incident Records", icon: "report", badgeKey: "openIncidents", managerOnly: true },
      { href: "/scans", label: "Card Scans", icon: "qr_code_scanner", managerOnly: true },
      { href: "/attendance", label: "Attendance", icon: "fact_check", managerOnly: true },
      { href: "/payroll", label: "Payroll Period", icon: "payments", managerOnly: true, needsPayroll: true },
      { href: "/sales", label: "Sales & Profit", icon: "trending_up", needsCharges: true },
    ],
  },
  {
    title: "Communication",
    items: [
      { href: "/messages", label: "Messages", icon: "chat_bubble", badgeKey: "unreadChat" },
      { href: "/announcements", label: "Send Message", icon: "campaign", managerOnly: true },
      { href: "/comms-report", label: "Communication Report", icon: "summarize", managerOnly: true },
    ],
  },
  {
    title: "Account",
    items: [
      { href: "/admins", label: "Admin", icon: "shield_person", badgeKey: "pendingAdmins", adminOnly: true },
      { href: "/guide", label: "Worker Guide", icon: "menu_book" },
      { href: "/terms", label: "Terms & Conditions", icon: "contract", adminOnly: true },
      { href: "/settings", label: "Settings", icon: "settings", headOfficeOnly: true },
    ],
  },
];

export function AdminSidebar({
  tenantName,
  logoUrl,
  name,
  email,
  isManager,
  isAdmin,
  isSuperAdmin,
  access = { payroll: true, charges: false, headOffice: true },
  counts,
  logout,
}: {
  tenantName: string;
  logoUrl?: string | null;
  name: string;
  email: string;
  isManager: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  access?: { payroll: boolean; charges: boolean; headOffice: boolean };
  counts: SidebarCounts;
  logout: (formData: FormData) => void;
}) {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [mobileOpen, setMobileOpen] = useState(false);

  // A layout does not re-render as you move between pages, so the counts the
  // server worked out when the shell loaded would otherwise sit there all day.
  // Every badge now refreshes, not just chat: a worker signing up while an
  // admin is on the Schedule used to leave Approvals dark until a hard
  // refresh, which is exactly when a badge is supposed to earn its keep.
  const liveCounts = useLiveCounts(counts);

  const toggle = (title: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(title) ? next.delete(title) : next.add(title);
      return next;
    });

  const closeMobile = () => setMobileOpen(false);

  const initials = name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  // Shared sidebar contents — rendered in both the desktop sidebar and the
  // mobile slide-in drawer.
  const inner = (
    <>
      {/* Logo / org */}
      <div className="flex items-center gap-3 px-5 py-5">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logoUrl}
            alt={tenantName}
            className="h-10 w-10 rounded-[20px] object-cover shadow-md"
          />
        ) : (
          <div
            className="flex h-10 w-10 items-center justify-center rounded-[20px] text-sm font-bold text-white shadow-md"
            style={{ background: "var(--accent, #886949)" }}
          >
            {tenantName[0]}
          </div>
        )}
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-bold">{tenantName}</div>
          <div className="text-xs font-medium text-white/50">Care Platform</div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto pb-3">
        {GROUPS.map((group) => {
          const items = group.items.filter(
            (i) =>
              (!i.managerOnly || isManager) &&
              (!i.adminOnly || isAdmin) &&
              (!i.superAdminOnly || isSuperAdmin) &&
              (!i.needsPayroll || access.payroll) &&
              (!i.needsCharges || access.charges) &&
              (!i.headOfficeOnly || access.headOffice),
          );
          if (items.length === 0) return null;
          const isCollapsed = collapsed.has(group.title);
          return (
            <div key={group.title} className="mb-0.5">
              <button
                onClick={() => toggle(group.title)}
                className="flex w-full items-center justify-between px-5 py-2 text-[11px] font-semibold uppercase tracking-wider text-white/40 transition hover:text-white/60"
              >
                {group.title}
                <span className="material-symbols-rounded text-[18px]">
                  {isCollapsed ? "expand_more" : "expand_less"}
                </span>
              </button>

              {!isCollapsed &&
                items.map((item) => {
                  const active =
                    path === item.href || path.startsWith(item.href + "/");
                  const badge = item.badgeKey ? liveCounts[item.badgeKey] : 0;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={closeMobile}
                      className={`flex items-center gap-3 border-l-[3px] px-5 py-2.5 text-sm transition ${
                        active
                          ? "border-[var(--accent,#886949)] bg-white/10 font-semibold text-white"
                          : "border-transparent text-white/75 hover:bg-white/5 hover:text-white"
                      }`}
                    >
                      <span
                        className="material-symbols-rounded text-[22px]"
                        style={{ fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}
                      >
                        {item.icon}
                      </span>
                      <span className="flex-1">{item.label}</span>
                      {badge > 0 && (
                        <span
                          className="flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white"
                          style={{ background: "var(--accent, #886949)" }}
                        >
                          {badge > 99 ? "99+" : badge}
                        </span>
                      )}
                    </Link>
                  );
                })}
            </div>
          );
        })}
      </nav>

      {/* User footer */}
      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 px-2">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
            style={{ background: "var(--accent, #886949)" }}
          >
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{name}</div>
            <div className="truncate text-xs text-white/50">{email}</div>
          </div>
        </div>
        <form action={logout}>
          <button className="mt-2 flex w-full items-center gap-2 rounded-2xl px-2 py-2 text-left text-xs font-medium text-white/70 transition hover:bg-white/10 hover:text-white">
            <span className="material-symbols-rounded text-[18px]">logout</span>
            Sign out
          </button>
        </form>
      </div>
    </>
  );

  return (
    <>
      {/* Mobile hamburger — sits in the top bar on phones */}
      <button
        onClick={() => setMobileOpen(true)}
        aria-label="Open menu"
        className="fixed left-3 top-2.5 z-40 flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] bg-white text-[var(--text-primary)] shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] md:hidden"
      >
        <span className="material-symbols-rounded text-[22px]">menu</span>
      </button>

      {/* Desktop sidebar */}
      <aside
        className="hidden w-64 shrink-0 flex-col text-white md:flex"
        style={{ background: "var(--brand)" }}
      >
        {inner}
      </aside>

      {/* Mobile slide-in drawer */}
      {mobileOpen && (
        <div className="md:hidden">
          <div
            className="fixed inset-0 z-40 bg-black/40"
            onClick={closeMobile}
          />
          <aside
            className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[82%] flex-col text-white shadow-2xl"
            style={{ background: "var(--brand)" }}
          >
            <button
              onClick={closeMobile}
              aria-label="Close menu"
              className="absolute right-3 top-5 z-10 text-white/70 transition hover:text-white"
            >
              <span className="material-symbols-rounded text-[22px]">close</span>
            </button>
            {inner}
          </aside>
        </div>
      )}
    </>
  );
}
