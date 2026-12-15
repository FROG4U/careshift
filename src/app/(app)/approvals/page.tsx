import { redirect } from "next/navigation";
import { requireScope } from "@/lib/tenant";
import { visibleBranchWhere } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import { approveWorker, rejectWorker } from "./actions";

export const dynamic = "force-dynamic";

function fmtDate(d: Date) {
  return d.toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default async function ApprovalsPage() {
  const { tenant, session, scope } = await requireScope();
  const isManager =
    session.role === "ADMIN" ||
    session.role === "SUPER_ADMIN" ||
    session.role === "COORDINATOR";
  if (!isManager) redirect("/dashboard");

  const [pending, branches, payLevels] = await Promise.all([
    prisma.user.findMany({
      where: { tenantId: tenant.id, status: "PENDING", role: "WORKER" },
      include: { staff: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.branch.findMany({
      where: { tenantId: tenant.id, ...visibleBranchWhere(scope) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.payLevel.findMany({
      where: { tenantId: tenant.id },
      orderBy: { sortOrder: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return (
    <div className="p-6 lg:p-8">
      <header className="mb-6 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e9f9f0] text-emerald-600">
          <span className="material-symbols-rounded text-[24px]">how_to_reg</span>
        </span>
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Worker approvals
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Support workers who signed up with your company code and are waiting to
            be let in.
          </p>
        </div>
      </header>

      {pending.length === 0 ? (
        <div className="rounded-[22px] border border-dashed border-[var(--border)] bg-white p-12 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e9f9f0] text-emerald-600">
            <span className="material-symbols-rounded text-2xl">how_to_reg</span>
          </div>
          <p className="font-semibold text-[var(--text-primary)]">No pending sign-ups</p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            New worker requests will appear here for you to approve.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {pending.map((u) => (
            <div
              key={u.id}
              className="rounded-[22px] border border-[var(--border)] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-sm font-bold text-white">
                    {(u.staff?.firstName ?? u.name ?? "?").slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <p className="text-base font-semibold text-[var(--text-primary)]">
                      {u.staff
                        ? `${u.staff.firstName} ${u.staff.lastName}`
                        : u.name}
                    </p>
                    <p className="text-sm text-[var(--text-secondary)]">{u.email}</p>
                    {(u.phone || u.staff?.phone) && (
                      <p className="text-sm text-[var(--text-secondary)]">
                        {u.phone ?? u.staff?.phone}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      Requested {fmtDate(u.createdAt)}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
                  Pending
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-[var(--border)] pt-4">
                <form action={approveWorker} className="flex flex-wrap items-end gap-3">
                  <input type="hidden" name="userId" value={u.id} />

                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-secondary)]">
                    Branch
                    <select
                      name="branchId"
                      defaultValue=""
                      className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-teal-100"
                    >
                      <option value="">Assign later</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-secondary)]">
                    Employment
                    <select
                      name="employmentType"
                      defaultValue="PERMANENT"
                      className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-teal-100"
                    >
                      <option value="PERMANENT">Permanent</option>
                      <option value="CASUAL">Casual</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-secondary)]">
                    Pay level
                    <select
                      name="payLevelId"
                      defaultValue=""
                      className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-teal-100"
                    >
                      <option value="">
                        {payLevels.length ? "Set later" : "No pay levels yet"}
                      </option>
                      {payLevels.map((pl) => (
                        <option key={pl.id} value={pl.id}>
                          {pl.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="submit"
                    className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90"
                  >
                    Approve
                  </button>
                </form>

                <form action={rejectWorker}>
                  <input type="hidden" name="userId" value={u.id} />
                  <button
                    type="submit"
                    className="rounded-2xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--background)]"
                  >
                    Decline
                  </button>
                </form>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
