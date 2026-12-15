import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fmtDate, fmtTime } from "@/lib/format";
import { ShiftOffer } from "@/components/ShiftOffer";
import { DutyInvite } from "@/components/worker/DutyInvite";
import { DUTY_LABELS, type DutyKind } from "@/lib/dutyTypes";
import { Linkify } from "@/components/Linkify";

export default async function PendingShiftsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.staffId) redirect("/dashboard");

  const account = await prisma.user.findUnique({
    where: { id: session.id },
    select: { status: true },
  });
  if (!account || account.status !== "APPROVED") redirect("/pending");

  const me = await prisma.staff.findUnique({
    where: { id: session.staffId },
    select: { branchId: true },
  });
  const branchWhere = me?.branchId ? { branchId: me.branchId } : {};

  const offers = await prisma.shift.findMany({
    where: {
      tenantId: session.tenantId,
      staffId: session.staffId,
      publishState: "PUBLISHED",
      ...branchWhere,
    },
    include: { client: true },
    orderBy: { start: "asc" },
  });

  // Meetings, supervision and training they have been asked to.
  const dutyInvites = await prisma.dutyAttendee.findMany({
    where: {
      tenantId: session.tenantId,
      staffId: session.staffId,
      status: "INVITED",
      duty: { end: { gte: new Date() } },
    },
    include: { duty: true },
    orderBy: { duty: { start: "asc" } },
  });

  return (
    <div className="space-y-4 p-4">
      <div className="px-1">
        <h1 className="font-display text-xl font-extrabold text-[var(--text-primary)]">Shift offers</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          New shifts sent to you - accept or decline.
        </p>
      </div>

      {dutyInvites.length > 0 && (
        <div className="space-y-3">
          {dutyInvites.map((i) => (
            <div
              key={i.id}
              className="rounded-[22px] border border-[#ddd5f7] bg-[#f0edff] p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
            >
              <div className="mb-1.5 inline-flex rounded-full bg-violet-100 px-2.5 py-1 text-[11px] font-semibold text-violet-700">
                {DUTY_LABELS[i.duty.kind as DutyKind] ?? i.duty.kind} ·{" "}
                {fmtDate(i.duty.start)}
              </div>
              <div className="text-lg font-bold text-[var(--text-primary)]">
                {i.duty.title}
              </div>
              <div className="text-sm text-[var(--text-secondary)]">
                {fmtTime(i.duty.start)} - {fmtTime(i.duty.end)} ·{" "}
                {((i.duty.end.getTime() - i.duty.start.getTime()) / 3600000).toFixed(2)} h
                paid
              </div>
              {i.duty.location && (
                <div className="mt-1 text-sm text-[var(--text-secondary)]">
                  📍 <Linkify text={i.duty.location} />
                </div>
              )}
              {i.duty.notes && (
                <div className="mt-1 text-sm italic text-[var(--text-secondary)]">
                  <Linkify text={i.duty.notes} />
                </div>
              )}
              <div className="mt-4">
                <DutyInvite dutyId={i.dutyId} />
              </div>
            </div>
          ))}
        </div>
      )}

      {offers.length === 0 && dutyInvites.length === 0 ? (
        <div className="rounded-[22px] border border-[var(--border)] bg-white p-10 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eaf2ff] text-[#2a6f8a]">
            <span className="material-symbols-rounded text-[30px]">inbox</span>
          </span>
          <p className="mt-3 font-bold text-[var(--text-primary)]">
            No pending shifts
          </p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            New shift offers from the office will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {offers.map((s) => (
            <div
              key={s.id}
              className="rounded-[22px] border border-[#f6e4bd] bg-[#fff4e0] p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
            >
              <div className="mb-1.5 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-700">
                {fmtDate(s.start)}
              </div>
              <div className="text-lg font-bold text-[var(--text-primary)]">
                {s.client.firstName} {s.client.lastName}
              </div>
              <div className="flex items-center gap-1 text-sm text-[var(--text-secondary)]">
                <span className="material-symbols-rounded text-[15px] text-[var(--text-muted)]">schedule</span>
                {fmtTime(s.start)} - {fmtTime(s.end)}
              </div>
              {s.client.address && (
                <div className="mt-1 text-sm text-[var(--text-muted)]">
                  📍 {s.client.address}
                </div>
              )}
              <div className="mt-4">
                <ShiftOffer shiftId={s.id} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
