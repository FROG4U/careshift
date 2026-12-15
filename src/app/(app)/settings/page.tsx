import { redirect } from "next/navigation";
import Link from "next/link";
import { headers } from "next/headers";
import { requireScope } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import {
  updateBranding,
  updateAttendanceSettings,
  updateLeaveSettings,
  generateJoinCode,
  clearJoinCode,
} from "./actions";
import { BranchesManager, type BranchRow } from "./BranchesManager";
import {
  ChargeRatesManager,
  type ChargeDefaultRow,
} from "./ChargeRatesManager";
import { CopyButton } from "./CopyButton";

const field =
  "mt-1 w-full rounded-2xl border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]";

const card =
  "rounded-[22px] bg-white border border-[var(--border)] shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]";

export default async function SettingsPage() {
  const { tenant, session , scope } = await requireScope();
  // Company-wide settings: head office only.
  if (!scope.headOffice) redirect("/dashboard");
  const isAdmin =
    session.role === "ADMIN" || session.role === "SUPER_ADMIN";

  // Build the public registration link (protocol + host) so admins can share it.
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3100";
  const proto = h.get("x-forwarded-proto") ?? "http";
  const registerUrl = `${proto}://${host}/register`;

  const branchRecords = isAdmin
    ? await prisma.branch.findMany({
        where: { tenantId: tenant.id },
        orderBy: { name: "asc" },
        include: { _count: { select: { staff: true, clients: true } } },
      })
    : [];
  const chargeDefaults: ChargeDefaultRow[] = isAdmin
    ? await prisma.chargeDefault.findMany({ where: { tenantId: tenant.id } })
    : [];

  const branches: BranchRow[] = branchRecords.map((b) => ({
    id: b.id,
    name: b.name,
    state: b.state,
    hq: b.hq,
    staff: b._count.staff,
    clients: b._count.clients,
  }));

  return (
    <div className="p-6 lg:p-8">
      <header className="mb-6 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#eaf2ff] text-[#2f6df6]">
          <span className="material-symbols-rounded text-[24px]">tune</span>
        </span>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Settings
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            White-label branding for {tenant.name}.
          </p>
        </div>
      </header>

      <div className={`max-w-lg p-6 ${card}`}>
        <div className="mb-4 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#f0edff] text-[#6d5bd0]">
            <span className="material-symbols-rounded text-[20px]">palette</span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">Branding</h2>
        </div>
        <form action={updateBranding} className="space-y-4">
          <label className="block text-sm font-medium text-[#44403c]">
            Organisation name
            <input name="name" defaultValue={tenant.name} className={field} />
          </label>
          <label className="block text-sm font-medium text-[#44403c]">
            Brand colour
            <div className="mt-1 flex items-center gap-3">
              <input
                name="brandColor"
                type="color"
                defaultValue={tenant.brandColor}
                className="h-10 w-16 cursor-pointer rounded-xl border border-[var(--border)]"
              />
              <span className="text-sm text-[var(--text-secondary)]">
                Applied across the sidebar, buttons and highlights.
              </span>
            </div>
          </label>
          <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90">
            Save branding
          </button>
        </form>
      </div>

      {/* Worker sign-up - company code + registration link */}
      <div className={`mt-6 max-w-lg p-6 ${card}`}>
        <div className="mb-1 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eaf2ff] text-[#2f6df6]">
            <span className="material-symbols-rounded text-[20px]">person_add</span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">Worker sign-up</h2>
        </div>
        <p className="mb-4 text-sm text-[var(--text-secondary)]">
          Support workers register themselves at the link below using this code.
          Each request lands in{" "}
          <Link href="/approvals" className="font-semibold text-[var(--brand)] hover:underline">
            Approvals
          </Link>{" "}
          for you to accept or decline.
        </p>

        <div className="rounded-2xl border border-[#d4e5ff] bg-[#eaf2ff] p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#2f6df6]">
            Company code
          </p>
          {tenant.joinCode ? (
            <div className="mt-1.5 flex items-center gap-3">
              <span className="font-mono text-2xl font-bold tracking-widest text-[var(--text-primary)]">
                {tenant.joinCode}
              </span>
              <CopyButton value={tenant.joinCode} label="Copy code" />
            </div>
          ) : (
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              Not set up yet - generate a code to let workers sign up.
            </p>
          )}
        </div>

        {tenant.joinCode && (
          <div className="mt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Registration link
            </p>
            <div className="mt-1.5 flex items-center gap-3">
              <code className="min-w-0 flex-1 truncate rounded-xl bg-[var(--background)] px-3 py-2 text-sm text-[var(--text-secondary)]">
                {registerUrl}
              </code>
              <CopyButton value={registerUrl} label="Copy link" />
            </div>
          </div>
        )}

        {isAdmin ? (
          <div className="mt-5 flex flex-wrap gap-3">
            <form action={generateJoinCode}>
              <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90">
                {tenant.joinCode ? "Regenerate code" : "Generate code"}
              </button>
            </form>
            {tenant.joinCode && (
              <form action={clearJoinCode}>
                <button className="rounded-2xl border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--background)]">
                  Turn off sign-up
                </button>
              </form>
            )}
          </div>
        ) : (
          <p className="mt-4 text-xs text-[var(--text-muted)]">
            Only an administrator can change the sign-up code.
          </p>
        )}

        {tenant.joinCode && (
          <p className="mt-4 text-xs text-[var(--text-muted)]">
            Regenerating makes the old code stop working - share the new one with
            your team.
          </p>
        )}
      </div>

      {isAdmin && (
        <div className="mt-6">
          <BranchesManager branches={branches} />
        </div>
      )}

      {isAdmin && (
        <div className="mt-6 max-w-3xl">
          <ChargeRatesManager
            defaults={chargeDefaults}
            superPct={tenant.superRate}
          />
        </div>
      )}

      {/* How paid time is rounded — changes what workers are paid, so it
          lives on its own rather than buried in the attendance card. */}
      <div className={`mt-6 max-w-lg p-6 ${card}`}>
        <div className="mb-1 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff4e0] text-[#c77d12]">
            <span className="material-symbols-rounded text-[20px]">timer</span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">Paid time rounding</h2>
        </div>
        <p className="mb-4 text-sm text-[var(--text-secondary)]">
          Paying to the exact minute gives figures like 11.6170 hours, which
          have to be typed into Xero to four decimals. Rounding up to a block
          puts every figure on one decimal. It only ever rounds up, so nobody
          is paid less than the time they worked.
        </p>
        <form action={updateAttendanceSettings} className="space-y-4">
          {/* The attendance fields post with this form too, so they keep their
              current values rather than falling back to the defaults. */}
          <input type="hidden" name="lateGraceMin" value={tenant.lateGraceMin} />
          <input type="hidden" name="earlyFinishGraceMin" value={tenant.earlyFinishGraceMin} />
          <input type="hidden" name="lateFinishGraceMin" value={tenant.lateFinishGraceMin} />
          <input type="hidden" name="ratingGreenAt" value={tenant.ratingGreenAt} />
          <input type="hidden" name="ratingAmberAt" value={tenant.ratingAmberAt} />
          <input type="hidden" name="lateNoticePenalty" value={tenant.lateNoticePenalty} />

          <label className="block text-xs font-medium text-[#57534e]">
            Round each shift up to
            <select
              name="payRoundingMin"
              defaultValue={String(tenant.payRoundingMin)}
              className={field}
            >
              <option value="0">Exact minutes (11.6170 h)</option>
              <option value="6">6 minutes - 0.1 h blocks (11.7 h)</option>
              <option value="15">15 minutes - 0.25 h blocks (11.75 h)</option>
              <option value="30">30 minutes - 0.5 h blocks (12.0 h)</option>
            </select>
          </label>
          <p className="text-xs text-[var(--text-secondary)]">
            On this fortnight, 6 minute blocks add about 1.6 hours across both
            branches.
          </p>

          <label className="flex items-start gap-2 rounded-2xl border border-[#f6e4bd] bg-[#fff4e0] p-3 text-xs text-[#57534e]">
            <input
              type="checkbox"
              name="minEngagementOnDuties"
              defaultChecked={tenant.minEngagementOnDuties}
              className="mt-0.5 accent-[var(--brand)]"
            />
            <span>
              <span className="font-semibold text-[#292524]">
                Apply the 2 hour minimum engagement to meetings and training
              </span>
              <br />
              A participant visit always pays at least 2 hours. Meetings do not,
              unless you tick this: a half hour online supervision would
              otherwise pay two hours. Tick it if your workers travel in to
              attend. A meeting held straight before or after a shift counts as
              part of that shift&apos;s engagement either way.
            </span>
          </label>
          <button
            type="submit"
            className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(28,25,23,0.05),0_10px_26px_-14px_rgba(28,25,23,0.18)] transition hover:opacity-90"
          >
            Save rounding
          </button>
        </form>
      </div>

      {/* Attendance thresholds - drive the worker reliability score */}
      <div className={`mt-6 max-w-lg p-6 ${card}`}>
        <div className="mb-1 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e9f9f0] text-[#15934f]">
            <span className="material-symbols-rounded text-[20px]">verified</span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">
            Attendance &amp; reliability
          </h2>
        </div>
        <p className="mb-4 text-sm text-[var(--text-secondary)]">
          How punctual a worker has to be before it counts against their score.
        </p>
        <form action={updateAttendanceSettings} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <label className="text-xs font-medium text-[#57534e]">
              Late start grace (min)
              <input
                name="lateGraceMin"
                type="number"
                min="0"
                max="120"
                defaultValue={tenant.lateGraceMin}
                className={field}
              />
            </label>
            <label className="text-xs font-medium text-[#57534e]">
              Early finish grace (min)
              <input
                name="earlyFinishGraceMin"
                type="number"
                min="0"
                max="120"
                defaultValue={tenant.earlyFinishGraceMin}
                className={field}
              />
            </label>
            <label className="text-xs font-medium text-[#57534e]">
              Late finish grace (min)
              <input
                name="lateFinishGraceMin"
                type="number"
                min="0"
                max="240"
                defaultValue={tenant.lateFinishGraceMin}
                className={field}
              />
            </label>
          </div>
          <p className="text-xs text-[#a8a29e]">
            Clocking in within the late-start grace still counts as on time.
            Clocking out more than the early-finish grace before the rostered
            end counts against the worker.
          </p>

          <div className="grid grid-cols-3 gap-3">
            <label className="text-xs font-medium text-[#57534e]">
              Green at or above (%)
              <input
                name="ratingGreenAt"
                type="number"
                min="1"
                max="100"
                defaultValue={tenant.ratingGreenAt}
                className={field}
              />
            </label>
            <label className="text-xs font-medium text-[#57534e]">
              Amber at or above (%)
              <input
                name="ratingAmberAt"
                type="number"
                min="0"
                max="99"
                defaultValue={tenant.ratingAmberAt}
                className={field}
              />
            </label>
            <label className="text-xs font-medium text-[#57534e]">
              “Running late” penalty
              <input
                name="lateNoticePenalty"
                type="number"
                min="0"
                max="50"
                defaultValue={tenant.lateNoticePenalty}
                className={field}
              />
            </label>
          </div>
          <p className="text-xs text-[#a8a29e]">
            Below the amber threshold shows red. Each “running late” report
            deducts the penalty from the worker&apos;s score.
          </p>

          <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90">
            Save attendance settings
          </button>
        </form>
      </div>

      {/* Leave & time off */}
      <div className={`mt-6 max-w-lg p-6 ${card}`}>
        <div className="mb-1 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#f0edff] text-[#6d5bd0]">
            <span className="material-symbols-rounded text-[20px]">beach_access</span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">Leave &amp; Time Off</h2>
        </div>
        <p className="mb-4 text-sm text-[var(--text-secondary)]">
          Yearly allowances used to work out each worker&apos;s balance.
        </p>
        <form action={updateLeaveSettings} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <label className="block text-sm font-medium text-[#44403c]">
              Annual leave (days/year)
              <input
                type="number"
                name="annualLeaveDays"
                min={0}
                max={365}
                defaultValue={tenant.annualLeaveDays}
                className={field}
              />
            </label>
            <label className="block text-sm font-medium text-[#44403c]">
              Sick leave (days/year)
              <input
                type="number"
                name="sickLeaveDays"
                min={0}
                max={365}
                defaultValue={tenant.sickLeaveDays}
                className={field}
              />
            </label>
          </div>
          <label className="flex items-center gap-3 rounded-2xl border border-[#ddd5f7] bg-[#f0edff] px-4 py-3">
            <input
              type="checkbox"
              name="showLeaveBalance"
              defaultChecked={tenant.showLeaveBalance}
              className="h-4 w-4 rounded accent-[var(--brand)]"
            />
            <span className="text-sm font-medium text-[#44403c]">
              Show leave balance on workers&apos; profiles
              <span className="block text-xs font-normal text-[#a8a29e]">
                Workers see days taken vs their allowance.
              </span>
            </span>
          </label>
          <button className="rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90">
            Save leave settings
          </button>
        </form>
      </div>

      {/* Public holidays - drive the public-holiday pay rate */}
      <Link
        href="/settings/holidays"
        className={`mt-6 flex max-w-lg items-center gap-4 p-6 transition hover:border-[var(--brand)] ${card}`}
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#ffeef0] text-[#d6455d]">
          <span className="material-symbols-rounded text-[22px]">calendar_month</span>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold text-[var(--text-primary)]">Public Holidays</h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Manage the holiday calendar per state, or import it from a URL.
            Shifts on these dates are paid at the public-holiday rate.
          </p>
        </div>
        <span className="material-symbols-rounded text-[22px] text-[var(--text-muted)]">
          arrow_forward
        </span>
      </Link>

      {/* The read-only door another system pulls data through. Super admins
          only - one key here reads everything. */}
      {session.role === "SUPER_ADMIN" && (
        <Link
          href="/settings/api"
          className={`mt-6 flex max-w-lg items-center gap-4 p-6 transition hover:border-[var(--brand)] ${card}`}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#f0edff] text-[#6d5bd0]">
            <span className="material-symbols-rounded text-[22px]">key</span>
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-bold text-[var(--text-primary)]">Data export (API)</h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Issue the read-only key another system uses to pull shifts, notes,
              timesheets and payroll out of here, and see what it has taken.
            </p>
          </div>
          <span className="material-symbols-rounded text-[22px] text-[var(--text-muted)]">
            arrow_forward
          </span>
        </Link>
      )}

      <div className={`mt-6 max-w-lg p-6 ${card}`}>
        <div className="mb-2 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff4e0] text-[#c77d12]">
            <span className="material-symbols-rounded text-[20px]">workspace_premium</span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">Plan</h2>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          You&apos;re on the{" "}
          <span className="font-semibold text-[var(--text-primary)]">PCG Shift Care</span>{" "}
          foundation - rostering, clock-in, timesheets and participant
          management. NDIS invoicing &amp; claiming arrives in the next phase.
        </p>
      </div>
    </div>
  );
}
