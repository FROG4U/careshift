"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export type LatLng = { lat: number; lng: number };
export type Trip = { purpose: string | null; km: number; path: LatLng[] };

/** Metres between two points (haversine). Used to judge GPS point-spacing so
 *  the route can be coloured by how trustworthy each segment is. */
function metres(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass bearing a->b in degrees (0 = north), for rotating a direction arrow. */
function bearing(a: LatLng, b: LatLng): number {
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(la2);
  const x =
    Math.cos(la1) * Math.sin(la2) -
    Math.sin(la1) * Math.cos(la2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// Route-accuracy palette. "good" = tight GPS fixes, "loose" = a moderate gap
// between fixes, "drop" = a big jump where signal was lost and the line is just
// a straight estimate between two far-apart points.
const SEG = {
  good: "#15803d",
  loose: "#d97706",
  drop: "#dc2626",
};
const CASING = "#0b2027";

type Quality = keyof typeof SEG;

/** Classify each segment of a path by GPS accuracy, ADAPTIVELY: a steadily
 *  tracked drive logs points at a roughly constant cadence, so we judge each
 *  gap against that drive's own typical (median) spacing rather than a fixed
 *  distance. Normal cadence -> "good"; a gap several times longer than typical
 *  (a real dropout where the line just jumps straight across) -> "loose"/"drop".
 *  Returns one Quality per segment (length = path.length - 1). */
function classifyPath(path: LatLng[]): Quality[] {
  const gaps: number[] = [];
  for (let i = 1; i < path.length; i++) gaps.push(metres(path[i - 1], path[i]));
  if (!gaps.length) return [];
  // Reference cadence = median of the MOVING gaps only. Points logged while the
  // vehicle is stopped cluster together (near-zero gaps); including them drags
  // the reference down so that normal driving spacing looks like a dropout.
  const moving = gaps.filter((g) => g > 15).sort((a, b) => a - b);
  const all = [...gaps].sort((a, b) => a - b);
  const ref =
    (moving.length ? moving[Math.floor(moving.length / 2)] : all[Math.floor(all.length / 2)]) ||
    100;
  // High absolute floors so ordinary driving cadence (often 100-400 m between
  // fixes at speed) stays "good"; a gap several times the drive's own typical
  // spacing is a genuine signal drop where the line just jumps straight across.
  const looseT = Math.max(300, ref * 3);
  const dropT = Math.max(800, ref * 6);
  return gaps.map((g) => (g > dropT ? "drop" : g > looseT ? "loose" : "good"));
}

/** A clean, modern map showing the clock-in/out points, the participant's
 *  geofence, and any transport routes coloured by GPS route accuracy. */
export function ShiftMap({
  center,
  radiusM,
  clockIn,
  clockOut,
  trips,
  heightPx = 256,
  rounded = true,
  centerLabel,
}: {
  center: LatLng | null;
  radiusM?: number;
  clockIn?: LatLng | null;
  clockOut?: LatLng | null;
  trips: Trip[];
  heightPx?: number;
  rounded?: boolean;
  centerLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<unknown>(null);

  // Does any trip have a signal-drop (estimated) stretch? Drives the legend.
  const hasDrop = trips.some((t) => classifyPath(t.path).includes("drop"));
  const hasLoose = trips.some((t) => classifyPath(t.path).includes("loose"));
  const totalKm = trips.reduce((s, t) => s + (t.km || 0), 0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !ref.current || mapRef.current) return;

      // Guard against React StrictMode double-mount leaving a stale
      // "_leaflet_id" on the element ("Map container is already initialized").
      const el = ref.current as HTMLDivElement & { _leaflet_id?: number };
      if (el._leaflet_id != null) delete el._leaflet_id;

      const map = L.map(ref.current, {
        scrollWheelZoom: false,
        zoomControl: true,
        attributionControl: true,
      });
      mapRef.current = map;

      // Clean, muted basemap (Esri Light Gray Canvas) — free, no API key, and
      // deliberately low-contrast so the coloured route and pins stand out.
      // Note the {z}/{y}/{x} order (y before x) for ArcGIS tiles.
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        {
          maxZoom: 19,
          attribution: "Tiles &copy; Esri",
        },
      ).addTo(map);

      const pts: [number, number][] = [];

      if (center) {
        L.circle([center.lat, center.lng], {
          radius: radiusM ?? 100,
          color: "#003146",
          weight: 1,
          fillColor: "#003146",
          fillOpacity: 0.07,
        }).addTo(map);
        // House marker for the participant's home.
        const home = L.divIcon({
          className: "",
          iconSize: [26, 26],
          iconAnchor: [13, 13],
          html:
            '<div style="width:26px;height:26px;border-radius:50%;background:#003146;' +
            'display:flex;align-items:center;justify-content:center;' +
            'box-shadow:0 1px 4px rgba(0,0,0,.35);border:2px solid #fff">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" ' +
            'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg></div>',
        });
        L.marker([center.lat, center.lng], { icon: home, interactive: !!centerLabel })
          .addTo(map)
          .bindTooltip(
            centerLabel ?? "Client location",
            centerLabel
              ? { permanent: true, direction: "top", offset: [0, -14] }
              : undefined,
          );
        pts.push([center.lat, center.lng]);
      }

      const pin = (fill: string, label: string): import("leaflet").DivIcon =>
        L.divIcon({
          className: "",
          iconSize: [16, 16],
          iconAnchor: [8, 8],
          html:
            `<div style="width:16px;height:16px;border-radius:50%;background:${fill};` +
            `border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)" title="${label}"></div>`,
        });

      if (clockIn) {
        L.marker([clockIn.lat, clockIn.lng], { icon: pin("#059669", "Clock in") })
          .addTo(map)
          .bindTooltip("Clock in");
        pts.push([clockIn.lat, clockIn.lng]);
      }
      if (clockOut) {
        L.marker([clockOut.lat, clockOut.lng], { icon: pin("#dc2626", "Clock out") })
          .addTo(map)
          .bindTooltip("Clock out");
        pts.push([clockOut.lat, clockOut.lng]);
      }

      trips.forEach((t, ti) => {
        const path = t.path;
        if (path.length >= 2) {
          const latlngs = path.map((p) => [p.lat, p.lng] as [number, number]);
          // Dark casing underneath for a crisp "driving line" look.
          L.polyline(latlngs, {
            color: CASING,
            weight: 7,
            opacity: 0.35,
            lineCap: "round",
            lineJoin: "round",
          }).addTo(map);

          // Each segment coloured + styled by GPS accuracy (adaptive).
          const classes = classifyPath(path);
          for (let i = 1; i < path.length; i++) {
            const q = classes[i - 1];
            L.polyline(
              [
                [path[i - 1].lat, path[i - 1].lng],
                [path[i].lat, path[i].lng],
              ],
              {
                color: SEG[q],
                weight: 4.5,
                opacity: 0.95,
                lineCap: "round",
                lineJoin: "round",
                dashArray: q === "drop" ? "4 7" : undefined,
              },
            ).addTo(map);
          }

          // Direction arrows at a few points along the route.
          const step = Math.max(1, Math.round((path.length - 1) / 6));
          for (let i = step; i < path.length; i += step) {
            const b = bearing(path[i - 1], path[i]);
            const arrow = L.divIcon({
              className: "",
              iconSize: [16, 16],
              iconAnchor: [8, 8],
              html:
                `<div style="transform:rotate(${b}deg);width:16px;height:16px;` +
                'display:flex;align-items:center;justify-content:center;color:#0b2027;' +
                'font-size:13px;line-height:1;text-shadow:0 0 2px #fff,0 0 2px #fff">&#9650;</div>',
            });
            L.marker([path[i].lat, path[i].lng], {
              icon: arrow,
              interactive: false,
              keyboard: false,
            }).addTo(map);
          }

          // Numbered start dot (handles multiple trips in one shift).
          const startDot = L.divIcon({
            className: "",
            iconSize: [20, 20],
            iconAnchor: [10, 10],
            html:
              '<div style="width:20px;height:20px;border-radius:50%;background:#003146;' +
              'color:#fff;font:700 11px system-ui;display:flex;align-items:center;' +
              'justify-content:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)">' +
              `${ti + 1}</div>`,
          });
          L.marker([path[0].lat, path[0].lng], { icon: startDot })
            .addTo(map)
            .bindTooltip(
              `Trip ${ti + 1} start${t.purpose ? ` · ${t.purpose}` : ""}`,
            );
          L.circleMarker([path[path.length - 1].lat, path[path.length - 1].lng], {
            radius: 5,
            color: "#fff",
            weight: 2,
            fillColor: "#003146",
            fillOpacity: 1,
          })
            .addTo(map)
            .bindTooltip(`Trip ${ti + 1} end · ${t.km.toFixed(1)} km`);
          latlngs.forEach((ll) => pts.push(ll));
        }
      });

      const bounds = pts.length > 1 ? L.latLngBounds(pts) : null;
      const fit = () => {
        map.invalidateSize();
        if (bounds) map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16, animate: false });
        else if (pts.length === 1) map.setView(pts[0], 15, { animate: false });
        else map.setView([-25.3, 133.8], 4);
      };
      // Defer past the modal's layout (double rAF) so fitBounds uses the final
      // container size, then re-fit a few times as tiles settle.
      requestAnimationFrame(() => requestAnimationFrame(fit));
      [250, 600, 1000].forEach((ms) => setTimeout(fit, ms));
    })();

    return () => {
      cancelled = true;
      const m = mapRef.current as { remove?: () => void } | null;
      if (m && typeof m.remove === "function") m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Height pinned inline so the map can never collapse if the utility class
  // is missing; bg gives a visible placeholder while tiles load.
  // `isolation: isolate` creates a stacking context so Leaflet's high z-index
  // panes can't paint on top of drawers/modals.
  return (
    <div
      className={`relative w-full ${rounded ? "rounded-2xl overflow-hidden" : ""}`}
      style={{ isolation: "isolate", position: "relative", zIndex: 0 }}
    >
      <div
        ref={ref}
        className="w-full bg-[#eef1f3]"
        style={{ height: heightPx, minHeight: heightPx }}
      />
      {(trips.length > 0 || totalKm > 0) && (
        <div
          style={{
            position: "absolute",
            left: 10,
            bottom: 10,
            zIndex: 800,
            pointerEvents: "none",
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
            alignItems: "center",
            background: "rgba(255,255,255,.92)",
            borderRadius: 10,
            padding: "6px 9px",
            boxShadow: "0 1px 6px rgba(0,0,0,.18)",
            font: "600 11px system-ui, sans-serif",
            color: "#0b2027",
          }}
        >
          <span style={{ fontWeight: 800 }}>{totalKm.toFixed(1)} km</span>
          <span style={{ opacity: 0.35 }}>|</span>
          <Swatch color={SEG.good} label="GPS good" />
          {hasLoose && <Swatch color={SEG.loose} label="loose" />}
          {hasDrop && <Swatch color={SEG.drop} label="estimated" dashed />}
        </div>
      )}
    </div>
  );
}

function Swatch({
  color,
  label,
  dashed,
}: {
  color: string;
  label: string;
  dashed?: boolean;
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <span
        style={{
          width: 14,
          height: 0,
          borderTop: `3px ${dashed ? "dashed" : "solid"} ${color}`,
          display: "inline-block",
        }}
      />
      <span style={{ color: "#334155", fontWeight: 600 }}>{label}</span>
    </span>
  );
}
