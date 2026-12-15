import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fmtDate } from "@/lib/format";
import { AvailabilityForm } from "@/components/worker/AvailabilityForm";
import { cancelAvailability } from "./actions";

const STATUS: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-700",
  APPROVED: "bg-emerald-100 text-emerald-700",
  REJECTED: "bg-rose-100 text-rose-700",
};

function label(a: {
  startDate: Date;
  endDate: Date;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
}) {
  const same = a.startDate.getTime() === a.endDate.getTime();
  if (!a.allDay && same)
    return `${fmtDate(a.startDate)} · ${a.startTime}-${a.endTime}`;
  if (same) return `${fmtDate(a.startDate)} · all day`;
  return `${fmtDate(a.startDate)} - ${fmtDate(a.endDate)}`;
}

export default async function AvailabilityPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.staffId) redirect("/dashboard");

  const account = await prisma.user.findUnique({
    where: { id: session.id },
    select: { status: true },
  });
  if (!account || account.status !== "APPROVED") redirect("/pending");

  const requests = await prisma.availability.findMany({
    where: { tenantId: session.tenantId, staffId: session.staffId },
    orderBy: { startDate: "desc" },
  });

  return (
    <div className="space-y-4 p-4">
      <AvailabilityForm />

      <section>
        <div className="mb-2.5 flex items-center gap-2 px-1">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#eaf2ff] text-[#2a6f8a]">
            <span className="material-symbols-rounded text-[18px]">event_busy</span>
          </span>
          <h2 className="font-bold text-[var(--text-primary)]">My time off</h2>
        </div>
        {requests.length === 0 ? (
          <div className="rounded-[22px] border border-[var(--border)] bg-white p-10 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#fff4e0] text-amber-600">
              <span className="material-symbols-rounded text-[30px]">beach_access</span>
            </span>
            <p className="mt-3 font-bold text-[var(--text-primary)]">No time off requested yet</p>
            <p className="mt-1 text-sm text-[var(--text-muted)]">Request some above and it will show here.</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {requests.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between gap-3 rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[var(--text-primary)]">{label(a)}</div>
                  {a.reason && (
                    <div className="truncate text-xs text-[var(--text-muted)]">{a.reason}</div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[a.status] ?? "bg-[#f1ece3] text-[#57534e]"}`}
                  >
                    {a.status.charAt(0) + a.status.slice(1).toLowerCase()}
                  </span>
                  {a.status === "PENDING" && (
                    <form action={cancelAvailability}>
                      <input type="hidden" name="id" value={a.id} />
                      <button
                        className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Cancel"
                      >
                        <span className="material-symbols-rounded text-[18px]">close</span>
                      </button>
                    </form>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
