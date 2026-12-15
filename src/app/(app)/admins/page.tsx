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
        <header className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c1917]">
            Admin
          </h1>
          <p className="text-sm text-[#78716c]">Your admin account.</p>
        </header>
        <section className="rounded-[20px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#1c1917]">
                {session.name}
              </p>
              <p className="text-xs text-[#78716c]">{session.email}</p>
            </div>
            <span className="rounded-full bg-[#f1ece3] px-2.5 py-1 text-xs font-semibold text-[#57534e]">
              {ROLE_LABELS[session.role as keyof typeof ROLE_LABELS] ??
                session.role}
            </span>
          </div>
          <p className="mt-4 border-t border-[#f1ece3] pt-4 text-xs text-[#a8a29e]">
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
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#1c1917]">
          Admins
        </h1>
        <p className="text-sm text-[#78716c]">
          Invite new admins, approve requests, and manage who is a super admin.
        </p>
      </header>

      {/* Invite an admin */}
      <section className="mb-6 rounded-[20px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
        <h2 className="text-sm font-bold text-[#1c1917]">Invite an admin</h2>
        <p className="mt-0.5 text-xs text-[#78716c]">
          Creates a private link. They open it, set a password, then you approve
          them below.
        </p>
        <InviteForm groups={groups} />

        {invites.length > 0 && (
          <div className="mt-4 space-y-3 border-t border-[#f1ece3] pt-4">
            {invites.map((inv) => (
              <div key={inv.id} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#44403c]">
                    {inv.email}
                    <span className="ml-2 rounded-full bg-[#f1ece3] px-2 py-0.5 text-[11px] text-[#78716c]">
                      {ROLE_LABELS[inv.role as keyof typeof ROLE_LABELS] ?? inv.role}
                    </span>
                  </p>
                  <form action={revokeInvite}>
                    <input type="hidden" name="id" value={inv.id} />
                    <button className="text-xs font-semibold text-red-600 hover:underline">
                      Revoke
                    </button>
                  </form>
                </div>
                <CopyLink url={`${base}/invite/${inv.token}`} />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Awaiting approval */}
      {pendingAdmins.length > 0 && (
        <section className="mb-6 rounded-[20px] border border-amber-200 bg-amber-50/50 p-5">
          <h2 className="text-sm font-bold text-[#1c1917]">Awaiting your approval</h2>
          <div className="mt-3 space-y-3">
            {pendingAdmins.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-white p-3"
              >
                <div>
                  <p className="text-sm font-semibold text-[#1c1917]">{u.name}</p>
                  <p className="text-xs text-[#78716c]">
                    {u.email} ·{" "}
                    {ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? u.role}
                  </p>
                </div>
                <div className="flex gap-2">
                  <form action={approveAdmin}>
                    <input type="hidden" name="userId" value={u.id} />
                    <button
                      className="rounded-lg px-4 py-2 text-sm font-semibold text-white"
                      style={{ background: "var(--brand)" }}
                    >
                      Approve
                    </button>
                  </form>
                  <form action={rejectAdmin}>
                    <input type="hidden" name="userId" value={u.id} />
                    <button className="rounded-lg border border-[#d6cec2] px-4 py-2 text-sm font-semibold text-[#57534e] hover:bg-[#faf6ef]">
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
      <section className="rounded-[20px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)]">
        <h2 className="text-sm font-bold text-[#1c1917]">Current admins</h2>
        <div className="mt-3 divide-y divide-[#f1ece3]">
          {admins.map((u) => {
            const isSuper = u.role === "SUPER_ADMIN";
            const isMe = u.id === session.id;
            return (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div>
                  <p className="text-sm font-semibold text-[#1c1917]">
                    {u.name}
                    {isMe && (
                      <span className="ml-2 text-xs font-normal text-[#a8a29e]">
                        (you)
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-[#78716c]">{u.email}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                      isSuper
                        ? "bg-[#003146] text-white"
                        : "bg-[#f1ece3] text-[#57534e]"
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
