import Link from "next/link";
import { redirect } from "next/navigation";
import { requireScope } from "@/lib/tenant";
import { isManager } from "@/lib/roles";
import { opsWhere } from "@/lib/scope";
import { prisma } from "@/lib/prisma";
import { fmtDate, fmtTime } from "@/lib/format";
import { DEFAULT_GEOFENCE_FT } from "@/lib/constants";

export const dynamic = "force-dynamic";

const FT_PER_M = 3.28084;

/**
 * Every scan of a clock-in card, with the ones worth a second look first.
 *
 * The card proves someone stood at a participant's door, but only if the
 * phone also said where it was. A scan with no position, or one taken a
 * suburb away, is the only way the feature can be cheated - so rather than
 * leave those buried one participant at a time, they get a page.
 *
 * Deliberately a review tool, not an accusation: most blanks are a phone in
 * a basement, which is the very situation the cards were built for. The
 * worker's own reason sits beside each one.
 */
export default async function ScansPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; only?: string }>;
}) {
  const { tenant, session, scope } = await requireScope();
  if (!isManager(session.role)) redirect("/dashboard");

  const { days, only } = await searchParams;
  const windowDays = Math.min(180, Math.max(1, Number(days) || 30));
  const problemsOnly = only === "problems";

  // A server component, re-rendered per request: "the last 30 days" has no
  // meaning without reading the clock.
  // eslint-disable-next-line react-hooks/purity -- not a render in the React sense
  const since = new Date(Date.now() - windowDays * 24 * 3_600_000);

  const scans = await prisma.qrScan.findMany({
    where: {
      tenantId: tenant.id,
      scannedAt: { gte: since },
      client: { ...opsWhere(scope) },
    },
    orderBy: { scannedAt: "desc" },
    take: 500,
    include: {
      client: { select: { firstName: true, lastName: true, geofenceFt: true, lat: true } },
      staff: { select: { firstName: true, lastName: true } },
    },
  });

  type Judged = (typeof scans)[number] & {
    radiusM: number;
    noLocation: boolean;
    farAway: boolean;
  };

  const judged: Judged[] = scans.map((s) => {
    const radiusM = (s.client.geofenceFt ?? DEFAULT_GEOFENCE_FT) / FT_PER_M;
    return {
      ...s,
      radiusM,
      noLocation: s.lat == null,
      farAway: s.distanceM != null && s.distanceM > radiusM,
    };
  });

  const problems = judged.filter((s) => s.noLocation || s.farAway);
  const shown = problemsOnly ? problems : judged;

  // Who it keeps happening to. One blank is a basement; ten is a conversation.
  const byWorker = new Map<string, number>();
  for (const s of problems) {
    const name = `${s.staff.firstName} ${s.staff.lastName}`;
    byWorker.set(name, (byWorker.get(name) ?? 0) + 1);
  }
  const repeat = [...byWorker.entries()]
    .filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1]);

  const tab = (label: string, href: string, active: boolean) => (
    <Link
      href={href}
      className={`rounded-full px-4 py-2 text-sm ${
        active
          ? "bg-[#003146] font-bold text-white"
          : "border border-[var(--border)] bg-white font-semibold text-[var(--text-secondary)]"
      }`}
    >
      {label}
    </Link>
  );

  const distanceLabel = (s: Judged) => {
    if (s.noLocation) return "no location";
    if (s.distanceM == null) return "position recorded";
    if (s.distanceM <= s.radiusM) return "at the home";
    return s.distanceM < 1000
      ? `${Math.round(s.distanceM)} m away`
      : `${(s.distanceM / 1000).toFixed(1)} km away`;
  };

  return (
    <div className="p-6 lg:p-8">
      <header className="mb-5 flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#eaf2ff] text-blue-600">
          <span className="material-symbols-rounded text-[24px]">qr_code_scanner</span>
        </span>
        <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          Card scans
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
          Every scan of a clock-in card in the last {windowDays}{" "}
          days. A scan
          records the time and, where the phone can get one, the position and
          how far that is from the participant&apos;s home. The ones without a
          position are the ones that could have been taken anywhere.
        </p>
        </div>
      </header>

      <div className="mb-5 flex flex-wrap gap-2">
        {tab(
          `Everything (${judged.length})`,
          `/scans?days=${windowDays}`,
          !problemsOnly,
        )}
        {tab(
          `Worth a look (${problems.length})`,
          `/scans?days=${windowDays}&only=problems`,
          problemsOnly,
        )}
        <span className="ml-auto flex gap-2">
          {[7, 30, 90].map((d) =>
            tab(
              `${d} days`,
              `/scans?days=${d}${problemsOnly ? "&only=problems" : ""}`,
              windowDays === d,
            ),
          )}
        </span>
      </div>

      {repeat.length > 0 && (
        <div className="mb-5 rounded-[22px] border border-[#f6e4bd] bg-[#fff4e0] p-4">
          <p className="flex items-center gap-2 font-semibold text-amber-900">
            <span className="material-symbols-rounded text-[20px]">person_alert</span>
            Keeps happening
          </p>
          <p className="mt-1 text-sm text-amber-900">
            One scan without a position is a phone in a basement. A pattern is
            worth asking about.
          </p>
          <ul className="mt-2 space-y-0.5 text-sm text-amber-900">
            {repeat.map(([name, n]) => (
              <li key={name}>
                <span className="font-semibold">{name}</span> - {n} scans worth
                a look
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="overflow-x-auto rounded-[22px] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04),0_14px_30px_-18px_rgba(28,25,23,0.22)]">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--background)] text-left text-xs uppercase tracking-wide text-[var(--text-muted)]">
            <tr>
              <th className="px-5 py-3 font-semibold">Scanned</th>
              <th className="px-5 py-3 font-semibold">Worker</th>
              <th className="px-5 py-3 font-semibold">Participant</th>
              <th className="px-5 py-3 font-semibold">In / out</th>
              <th className="px-5 py-3 font-semibold">Where</th>
              <th className="px-5 py-3 font-semibold">Sent</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {shown.map((s) => (
              <tr
                key={s.id}
                className={s.noLocation || s.farAway ? "bg-amber-50/60" : "hover:bg-[var(--background)]"}
              >
                <td className="whitespace-nowrap px-5 py-3 font-medium text-[var(--text-primary)]">
                  {fmtDate(s.scannedAt)} {fmtTime(s.scannedAt)}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-[var(--text-primary)]">
                  {s.staff.firstName} {s.staff.lastName}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-[var(--text-primary)]">
                  {s.client.firstName} {s.client.lastName}
                </td>
                <td className="whitespace-nowrap px-5 py-3">
                  {s.outcome === "CLOCKED_IN" ? (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">in</span>
                  ) : s.outcome === "CLOCKED_OUT" ? (
                    <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700">out</span>
                  ) : (
                    <span className="rounded-full bg-[#f1ece3] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)]">
                      no shift matched
                    </span>
                  )}
                </td>
                <td className="px-5 py-3">
                  <span
                    className={
                      s.noLocation || s.farAway
                        ? "font-semibold text-amber-800"
                        : "text-[#57534e]"
                    }
                  >
                    {distanceLabel(s)}
                  </span>
                  {s.noLocationReason && (
                    <div className="text-xs text-[#78716c]">
                      &ldquo;{s.noLocationReason}&rdquo;
                    </div>
                  )}
                  {s.client.lat == null && (
                    <div className="text-xs text-[#a8a29e]">
                      no address pin set for this participant
                    </div>
                  )}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-[#78716c]">
                  {s.offline ? (
                    <>
                      held, sent {fmtTime(s.syncedAt)}
                      {s.driftSec != null && Math.abs(s.driftSec) > 300 && (
                        <div className="text-xs text-amber-700">
                          phone clock {Math.abs(Math.round(s.driftSec / 60))} min{" "}
                          {s.driftSec > 0 ? "ahead" : "behind"}
                        </div>
                      )}
                    </>
                  ) : (
                    "straight away"
                  )}
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-[var(--text-muted)]">
                  {problemsOnly
                    ? "Nothing worth a look in this period. Every scan had a position and was at the home."
                    : "No card scans in this period."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
