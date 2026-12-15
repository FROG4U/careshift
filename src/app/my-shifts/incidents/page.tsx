import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fmtDateTime } from "@/lib/format";
import {
  incidentLabel,
  INCIDENT_STATUS_LABELS,
  type IncidentStatus,
} from "@/lib/constants";

export default async function MyIncidentsPage({
  searchParams,
}: {
  searchParams: Promise<{ filed?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { filed } = await searchParams;

  const incidents = await prisma.incident.findMany({
    where: { tenantId: session.tenantId, reportedById: session.id },
    include: { client: true, photos: true },
    orderBy: { createdAt: "desc" },
  });

  return (
    <div className="space-y-4 p-4">
      {filed && (
        <div className="flex items-start gap-2.5 rounded-[22px] border border-[#cceedd] bg-[#e9f9f0] p-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <span className="material-symbols-rounded text-[20px]">check_circle</span>
          </span>
          <p className="text-sm text-emerald-800">
            <strong>Report sent.</strong> The office has been notified and will
            follow up with you.
          </p>
        </div>
      )}

      <Link
        href="/my-shifts/incidents/new"
        className="flex items-center justify-center gap-2 rounded-[22px] bg-[#003146] px-4 py-4 text-base font-bold text-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)] transition hover:opacity-90 active:scale-[0.99]"
      >
        <span className="material-symbols-rounded">report</span>
        Report an incident
      </Link>

      {incidents.length === 0 ? (
        <div className="rounded-[22px] border border-[var(--border)] bg-white p-10 text-center shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#ffeef0] text-rose-600">
            <span className="material-symbols-rounded text-[30px]">report</span>
          </span>
          <p className="mt-3 font-bold text-[var(--text-primary)]">No reports yet</p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Anything you report appears here so you can see what happened with it.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
            My reports
          </h2>
          {incidents.map((i) => (
            <div
              key={i.id}
              className="rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-bold text-[var(--text-primary)]">
                    {incidentLabel(i.type)}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {fmtDateTime(i.occurredAt)}
                    {i.client && ` · ${i.client.firstName} ${i.client.lastName}`}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    i.status === "CLOSED"
                      ? "bg-[#f1ece3] text-[#57534e]"
                      : i.status === "UNDER_REVIEW"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-blue-100 text-blue-700"
                  }`}
                >
                  {INCIDENT_STATUS_LABELS[i.status as IncidentStatus] ?? i.status}
                </span>
              </div>

              {i.reportable && (
                <span className="mt-2 inline-block rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-700">
                  NDIS reportable
                </span>
              )}

              <p className="mt-2 line-clamp-3 text-sm text-[var(--text-secondary)]">
                {i.description}
              </p>

              {i.photos.length > 0 && (
                <div className="mt-2 flex items-center gap-1 text-xs text-[var(--text-muted)]">
                  <span className="material-symbols-rounded text-[16px]">image</span>
                  {i.photos.length} photo{i.photos.length === 1 ? "" : "s"}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
