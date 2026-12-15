import Link from "next/link";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { requireScope } from "@/lib/tenant";
import { opsWhere } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import { isManager } from "@/lib/roles";
import { fmtDateTime } from "@/lib/format";
import {
  incidentLabel,
  INCIDENT_STATUSES,
  INCIDENT_STATUS_LABELS,
  INCIDENT_SEVERITY_LABELS,
  type IncidentSeverity,
  type IncidentStatus,
} from "@/lib/constants";
import { updateIncident } from "../actions";

export default async function IncidentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { tenant, session, scope } = await requireScope();
  if (!isManager(session.role)) redirect("/dashboard");

  const { id } = await params;
  const incident = await prisma.incident.findFirst({
    // The same branch filter the save uses. Without it a manager could open
    // an incident their access does not cover, press Save, and have nothing
    // happen with nothing to tell them why.
    where: { id, tenantId: tenant.id, ...opsWhere(scope) },
    include: {
      client: true,
      staff: true,
      branch: true,
      shift: true,
      photos: true,
      reportedBy: { select: { name: true, email: true } },
    },
  });
  if (!incident) notFound();

  const Row = ({
    label,
    children,
  }: {
    label: string;
    children: React.ReactNode;
  }) => (
    <div className="border-b border-[#f1ece3] py-3 last:border-0">
      <div className="text-xs font-semibold uppercase tracking-wide text-[#a8a29e]">
        {label}
      </div>
      <div className="mt-1 whitespace-pre-wrap text-sm text-[#292524]">
        {children}
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl p-6 lg:p-8">
      <Link
        href="/incidents"
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-[#78716c] hover:text-[#292524]"
      >
        <span className="material-symbols-rounded text-[18px]">arrow_back</span>
        Incident records
      </Link>

      <header className="mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c1917]">
            {incidentLabel(incident.type)}
          </h1>
          {incident.reportable && (
            <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-700">
              NDIS reportable
            </span>
          )}
          <span className="rounded-full bg-[#f1ece3] px-2.5 py-1 text-xs font-bold text-[#57534e]">
            {INCIDENT_STATUS_LABELS[incident.status as IncidentStatus] ??
              incident.status}
          </span>
        </div>
        <p className="mt-1 text-sm text-[#78716c]">
          Reported by {incident.reportedBy.name} ·{" "}
          {fmtDateTime(incident.createdAt)}
        </p>
      </header>

      {incident.reportable && incident.status !== "CLOSED" && (
        <div className="mb-5 flex items-start gap-2 rounded-[20px] border border-red-200 bg-red-50 p-4">
          <span className="material-symbols-rounded text-red-600">gavel</span>
          <p className="text-sm text-red-800">
            <strong>This is a reportable incident.</strong> It must be notified
            to the NDIS Quality and Safeguards Commission — within 24 hours for
            death, serious injury, abuse or neglect, unlawful contact and
            sexual misconduct; within 5 business days for unauthorised
            restrictive practice. Recording it here does not notify the
            Commission for you.
          </p>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="rounded-[22px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
          <h2 className="mb-1 flex items-center gap-2.5 font-bold text-[#1c1917]">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#eaf2ff]">
              <span className="material-symbols-rounded text-[20px] text-[#2563a8]">
                description
              </span>
            </span>
            Report details
          </h2>
          <Row label="What happened">{incident.description}</Row>
          <Row label="When">{fmtDateTime(incident.occurredAt)}</Row>
          {incident.location && <Row label="Where">{incident.location}</Row>}
          <Row label="Severity">
            {INCIDENT_SEVERITY_LABELS[incident.severity as IncidentSeverity] ??
              incident.severity}
          </Row>
          {incident.immediateAction && (
            <Row label="Action taken straight away">
              {incident.immediateAction}
            </Row>
          )}
          {incident.injuries && <Row label="Injuries">{incident.injuries}</Row>}
          <Row label="Medical treatment">
            {incident.medicalTreatment
              ? incident.medicalDetail || "Yes"
              : "No treatment needed"}
          </Row>
          {incident.witnesses && (
            <Row label="Witnesses">{incident.witnesses}</Row>
          )}
          <Row label="Police">
            {incident.policeNotified
              ? `Called${incident.policeReference ? ` · ref ${incident.policeReference}` : ""}`
              : "Not called"}
          </Row>
          <Row label="Family / guardian notified">
            {incident.familyNotified ? "Yes" : "Not yet"}
          </Row>

          {incident.photos.length > 0 && (
            <div className="pt-4">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#a8a29e]">
                Photos
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {incident.photos.map((p, i) => (
                  <figure
                    key={p.id}
                    className="overflow-hidden rounded-2xl border border-[#e8e2d9]"
                  >
                    <a href={p.url} target="_blank" rel="noreferrer" className="block">
                      <Image
                        src={p.url}
                        alt={p.caption ?? `Incident photo ${i + 1}`}
                        width={400}
                        height={300}
                        className="h-32 w-full object-cover"
                        unoptimized
                      />
                    </a>
                    <figcaption className="space-y-1.5 px-2.5 py-2">
                      {p.caption ? (
                        <p className="text-xs text-[#44403c]">{p.caption}</p>
                      ) : (
                        <p className="text-xs italic text-[#a8a29e]">
                          No comment added
                        </p>
                      )}
                      {/* The worker's own words, then the link itself, which
                          is what gets pasted into an NDIS notification or
                          sent on to a plan manager. */}
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 text-[11px] font-semibold text-[var(--brand)]"
                      >
                        <span className="material-symbols-rounded text-[14px]">
                          open_in_new
                        </span>
                        Open photo {i + 1}
                      </a>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-5">
          <div className="rounded-[22px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
            <h2 className="mb-3 flex items-center gap-2.5 font-bold text-[#1c1917]">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e9f9f0]">
                <span className="material-symbols-rounded text-[20px] text-[#16a34a]">
                  group
                </span>
              </span>
              Who
            </h2>
            <Row label="Participant">
              {incident.client
                ? `${incident.client.firstName} ${incident.client.lastName}`
                : "Not about a participant"}
            </Row>
            <Row label="Worker">
              {incident.staff
                ? `${incident.staff.firstName} ${incident.staff.lastName}`
                : incident.reportedBy.name}
            </Row>
            {incident.branch && <Row label="Branch">{incident.branch.name}</Row>}
            {incident.shift && (
              <Row label="During shift">
                {fmtDateTime(incident.shift.start)}
              </Row>
            )}
          </div>

          <form
            action={updateIncident}
            className="rounded-[22px] border border-[#e8e2d9] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]"
          >
            <input type="hidden" name="id" value={incident.id} />
            <h2 className="mb-3 flex items-center gap-2.5 font-bold text-[#1c1917]">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f0edff]">
                <span className="material-symbols-rounded text-[20px] text-[#7c3aed]">
                  rate_review
                </span>
              </span>
              Office review
            </h2>

            <label className="mb-1.5 block text-sm font-semibold text-[#44403c]">
              Status
            </label>
            <select
              name="status"
              defaultValue={incident.status}
              className="mb-3 w-full rounded-lg border border-[#d6cec2] px-3 py-2 text-sm"
            >
              {INCIDENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {INCIDENT_STATUS_LABELS[s]}
                </option>
              ))}
            </select>

            <label className="mb-1.5 block text-sm font-semibold text-[#44403c]">
              Findings / follow-up
            </label>
            <textarea
              name="reviewNotes"
              rows={5}
              defaultValue={incident.reviewNotes ?? ""}
              placeholder="What was done, who was contacted, any changes made."
              className="mb-3 w-full rounded-lg border border-[#d6cec2] px-3 py-2 text-sm"
            />

            <button className="w-full rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90">
              Save review
            </button>

            {incident.reviewedAt && (
              <p className="mt-2 text-center text-xs text-[#a8a29e]">
                Last updated {fmtDateTime(incident.reviewedAt)}
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
