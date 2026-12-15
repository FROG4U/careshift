import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { GuideContent } from "@/components/GuideContent";
import { DEFAULT_GEOFENCE_FT } from "@/lib/constants";

export default async function WorkerGuidePage() {
  const session = await getSession();
  if (!session) redirect("/login");

  const [tenant, staff] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: session.tenantId } }),
    session.staffId
      ? prisma.staff.findUnique({
          where: { id: session.staffId },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);
  if (!tenant) redirect("/login");

  // Show the radius this worker's own participants actually use, not the
  // default - a guide quoting a number that doesn't apply is worse than none.
  const clients = staff
    ? await prisma.client.findMany({
        where: { tenantId: tenant.id, active: true, shifts: { some: { staffId: staff.id } } },
        select: { geofenceFt: true },
      })
    : [];
  const radii = [...new Set(clients.map((c) => c.geofenceFt))];
  const geofenceFt = radii.length === 1 ? radii[0] : DEFAULT_GEOFENCE_FT;

  return (
    <div className="mx-auto max-w-md px-4 py-5">
      <div className="mb-4 flex items-start gap-3 rounded-[22px] border border-[#d4e5ff] bg-[#eaf2ff] p-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-[#2a6f8a]">
          <span className="material-symbols-rounded text-[22px]">help</span>
        </span>
        <div>
          <h1 className="font-display text-xl font-extrabold text-[var(--text-primary)]">How this app works</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Clocking in, the card, notes, handovers, pay and more - with examples of how to do each one.
          </p>
        </div>
      </div>
      <GuideContent
        s={{
          geofenceFt,
          lateGraceMin: tenant.lateGraceMin,
          earlyFinishGraceMin: tenant.earlyFinishGraceMin,
          lateFinishGraceMin: tenant.lateFinishGraceMin,
          ratingGreenAt: tenant.ratingGreenAt,
          ratingAmberAt: tenant.ratingAmberAt,
          lateNoticePenalty: tenant.lateNoticePenalty,
          payRoundingMin: tenant.payRoundingMin,
        }}
      />
    </div>
  );
}
