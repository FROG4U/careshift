import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireTenant } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { isAdmin, isSuperAdmin } from "@/lib/roles";
import { ROLE_LABELS } from "@/lib/constants";
import { CopyLink } from "./CopyLink";
import { AdminRowActions } from "./AdminRowActions";
import { InviteForm } from "./InviteForm";
import { RemovedAdmins } from "./RemovedAdmins";
import { BranchPermissions, type AccessGroup, type GroupTicks } from "./BranchPermissions";
import {
  revokeInvite,
  approveAdmin,
  rejectAdmin,
  setAdminRole,
} from "./actions";

export const dynamic = "force-dynamic";

export default async function AdminsPage() {
  const { tenant, session } = await requireTenant();
  if (!isAdmin(session.role)) redirect("/dashboard");

  // Regular admins only see their own account. Managing other admins (invite,
  // approve, promote) is super-admin only.
  if (!isSuperAdmin(session.role)) {
    return (
      <div className="max-w-3xl p-6 lg:p-8">
        <header className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f0edff] text-[var(--brand)]">
            <span className="material-symbols-rounded text-[24px]">
              shield_person
            </span>
          </span>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)] font-display">
              Admin
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Your admin account.
            </p>
          </div>
        </header>
        <section className="rounded-[22px] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-bold text-white">
                {session.name
                  .split(" ")
                  .map((w) => w[0])
                  .slice(0, 2)
                  .join("")}
              </span>
              <div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {session.name}
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {session.email}
                </p>
              </div>
            </div>
            <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold text-violet-700">
              {ROLE_LABELS[session.role as keyof typeof ROLE_LABELS] ??
                session.role}
            </span>
          </div>
          <p className="mt-4 border-t border-[var(--border)] pt-4 text-xs text-[var(--text-muted)]">
            Only a super admin can invite new admins or change roles.
          </p>
        </section>
      </div>
    );
  }

  const [admins, pendingAdmins, invites, removedAdmins, branches] = await Promise.all([
    prisma.user.findMany({
      where: {
        tenantId: tenant.id,
        role: { in: ["ADMIN", "SUPER_ADMIN"] },
        status: "APPROVED",
      },
      orderBy: [{ role: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        allBranches: true,
        branchAccess: {
          select: { hqGroup: true, branchId: true, ops: true, finance: true, message: true },
        },
      },
    }),
    prisma.user.findMany({
      where: {
        tenantId: tenant.id,
        role: { in: ["ADMIN", "SUPER_ADMIN"] },
        status: "PENDING",
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        allBranches: true,
        branchAccess: {
          select: { hqGroup: true, branchId: true, ops: true, finance: true, message: true },
        },
      },
    }),
    prisma.adminInvite.findMany({
      where: { tenantId: tenant.id, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    }),
    prisma.user.findMany({
      where: {
        tenantId: tenant.id,
        role: { in: ["ADMIN", "SUPER_ADMIN"] },
        status: "REMOVED",
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    }),
    prisma.branch.findMany({
      where: { tenantId: tenant.id },
      orderBy: [{ hq: "desc" }, { createdAt: "asc" }],
      select: { id: true, name: true, state: true, hq: true },
    }),
  ]);

  // The tick rows: the whole of HQ, then every branch on its own - so an
  // admin can have all of HQ, just one HQ branch, or only Perth.
  const hqBranches = branches.filter((b) => b.hq);
  const groups: AccessGroup[] = [
    ...(hqBranches.length
      ? [
          {
            key: "HQ",
            label: "Whole of HQ",
            detail: `${hqBranches.map((b) => b.name).join(", ")} and any HQ branch added later`,
            hq: false,
            isGroup: true,
          },
        ]
      : []),
    ...branches.map((b) => ({
      key: b.id,
      label: b.name,
      detail: `${b.hq ? "HQ branch" : "Separate branch"}${b.state ? ` · ${b.state}` : ""}`,
      hq: b.hq,
      isGroup: false,
    })),
  ];
  // What each admin's ticks currently are. Not set up yet: every branch for
  // shifts, people, payroll and messaging - and Finances (income, outgoings,
  // charges) only for super admins, which is what they could see before.
  const ticksFor = (u: {
    role: string;
    allBranches: boolean;
    branchAccess: (typeof admins)[number]["branchAccess"];
  }): GroupTicks[] =>
    u.allBranches
      ? groups.map((g) => ({
          key: g.key,
          ops: true,
          finance: u.role === "SUPER_ADMIN",
          message: true,
        }))
      : u.branchAccess.map((a) => ({
          key: a.hqGroup ? "HQ" : (a.branchId ?? ""),
          ops: a.ops,
          finance: a.finance,
          message: a.message,
        }));

  const h = await headers();
  const host = h.get("host") ?? "";
  const proto = host.includes("localhost") ? "http" : "https";
  const base = `${proto}://${host}`;

  return (
    <div className="max-w-3xl p-6 lg:p-8">
      <header className="mb-6 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f0edff] text-[var(--brand)]">
          <span className="material-symbols-rounded text-[24px]">
            shield_person
          </span>
        </span>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)] font-display">
            Admins
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Invite new admins, approve requests, and manage who is a super admin.
          </p>
        </div>
      </header>

      {/* Invite an admin */}
      <section className="mb-6 overflow-hidden rounded-[22px] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 pt-5 pb-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eaf2ff] text-blue-600">
            <span className="material-symbols-rounded text-[20px]">
              person_add
            </span>
          </span>
          <div>
            <h2 className="font-bold text-[var(--text-primary)]">
              Invite an admin
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Creates a private link. They open it, set a password, then you
              approve them below.
            </p>
          </div>
        </div>
        <div className="p-5">
          <InviteForm groups={groups} />

          {invites.length > 0 && (
            <div className="mt-4 space-y-3 border-t border-[var(--border)] pt-4">
              {invites.map((inv) => (
                <div key={inv.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-[var(--text-primary)]">
                      {inv.email}
                      <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
                        {ROLE_LABELS[inv.role as keyof typeof ROLE_LABELS] ?? inv.role}
                      </span>
                    </p>
                    <form action={revokeInvite}>
                      <input type="hidden" name="id" value={inv.id} />
                      <button className="text-xs font-semibold text-rose-600 hover:underline">
                        Revoke
                      </button>
                    </form>
                  </div>
                  <CopyLink url={`${base}/invite/${inv.token}`} />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Awaiting approval */}
      {pendingAdmins.length > 0 && (
        <section className="mb-6 rounded-[22px] border border-[#f6e4bd] bg-[#fff4e0] p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <h2 className="flex items-center gap-2 font-bold text-[var(--text-primary)]">
            <span className="material-symbols-rounded text-[20px] text-amber-600">
              hourglass_top
            </span>
            Awaiting your approval
          </h2>
          <div className="mt-3 space-y-3">
            {pendingAdmins.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f6e4bd] bg-white p-3"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-bold text-white">
                    {u.name
                      .split(" ")
                      .map((w) => w[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {u.name}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {u.email} ·{" "}
                      {ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? u.role}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <form action={approveAdmin}>
                    <input type="hidden" name="userId" value={u.id} />
                    <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90">
                      Approve
                    </button>
                  </form>
                  <form action={rejectAdmin}>
                    <input type="hidden" name="userId" value={u.id} />
                    <button className="rounded-2xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--background)]">
                      Decline
                    </button>
                  </form>
                </div>
                {/* Check what they'll see before letting them in. */}
                <BranchPermissions
                  userId={u.id}
                  name={u.name.split(" ")[0]}
                  groups={groups}
                  initial={ticksFor(u)}
                  isMe={false}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Current admins */}
      <section className="overflow-hidden rounded-[22px] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 pt-5 pb-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e9f9f0] text-emerald-600">
            <span className="material-symbols-rounded text-[20px]">
              group
            </span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">Current admins</h2>
        </div>
        <div className="divide-y divide-[var(--border)] px-5">
          {admins.map((u) => {
            const isSuper = u.role === "SUPER_ADMIN";
            const isMe = u.id === session.id;
            return (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-bold text-white">
                    {u.name
                      .split(" ")
                      .map((w) => w[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {u.name}
                      {isMe && (
                        <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">
                          (you)
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">{u.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                      isSuper
                        ? "bg-[#003146] text-white"
                        : "bg-violet-100 text-violet-700"
                    }`}
                  >
                    {ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? u.role}
                  </span>
                  {!isMe && (
                    <form action={setAdminRole}>
                      <input type="hidden" name="userId" value={u.id} />
                      <input
                        type="hidden"
                        name="role"
                        value={isSuper ? "ADMIN" : "SUPER_ADMIN"}
                      />
                      <button className="text-xs font-semibold text-[#886949] hover:underline">
                        {isSuper ? "Make admin" : "Make super admin"}
                      </button>
                    </form>
                  )}
                  {!isMe && (
                    <AdminRowActions userId={u.id} name={u.name} />
                  )}
                </div>
                {/* What this admin may see: Whole of HQ, Whole of Perth... */}
                <BranchPermissions
                  userId={u.id}
                  name={u.name.split(" ")[0]}
                  groups={groups}
                  initial={ticksFor(u)}
                  isMe={isMe}
                />
              </div>
            );
          })}
        </div>
      </section>

      <RemovedAdmins admins={removedAdmins} />
    </div>
  );
}
