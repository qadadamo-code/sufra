/**
 * Real map, default engine: MapLibre GL JS + OpenFreeMap vector tiles (free, no key, no billing).
 *  - Google-Maps-like look: the OpenFreeMap "liberty" style (or "dark" in dark mode), labels in Arabic
 *    (`name:ar`, falling back to the local name) or English, category pins (restaurant / café / hotel) in Sufra
 *    colours, clustering (supercluster, shared with the other engines), a pulsing user dot + accuracy circle.
 *  - Cooperative gestures (MapLibre's own handler, localised): one finger / plain wheel scroll the PAGE;
 *    two fingers / Ctrl(⌘)+wheel move and zoom the map. "Move map" (✋) switches one-finger dragging on.
 *  - No WebGL, tiles blocked or offline → onFail, and the wrapper swaps in the drawn offline map.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, GeoJSONSource, Map as MLMap, Marker } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { MAP_ATTRIBUTION } from "@/data/osm-attribution";
import { CAIRO, clusterHtml, cssVar, makeIndex, originHtml, pinHtml, userHtml, type EngineHandle, type EngineProps } from "./types";

const STYLE = { light: "https://tiles.openfreemap.org/styles/liberty", dark: "https://tiles.openfreemap.org/styles/dark" };
// Egypt's north: Alexandria → Cairo/Giza with room around (lng, lat)
const BOUNDS: [[number, number], [number, number]] = [[28.6, 28.9], [32.9, 32.0]];

try {
  maplibregl.setWorkerUrl(new URL(workerUrl, window.location.href).href);
} catch {
  /* SSR / tests */
}

let webgl: boolean | null = null;
function hasWebGL(): boolean {
  if (webgl !== null) return webgl;
  try {
    const c = document.createElement("canvas");
    webgl = !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    webgl = false;
  }
  return webgl;
}

const el = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d.firstElementChild as HTMLElement;
};

/** Accuracy circle as a GeoJSON polygon (metres → degrees). */
function circle(lat: number, lng: number, m: number) {
  const pts: [number, number][] = [];
  const dLat = m / 111320;
  const dLng = m / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return { type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [pts] } };
}

/** Label language: Arabic labels (fall back to the local name), or English. */
function localise(m: MLMap, lang: "ar" | "en") {
  const field: ExpressionSpecification =
    lang === "ar" ? ["coalesce", ["get", "name:ar"], ["get", "name"]] : ["coalesce", ["get", "name:en"], ["get", "name_en"], ["get", "name:latin"], ["get", "name"]];
  for (const layer of m.getStyle()?.layers ?? []) {
    if (layer.type !== "symbol") continue;
    const tf = m.getLayoutProperty(layer.id, "text-field");
    if (tf == null) continue;
    // keep house numbers / refs (shields) as they are
    if (typeof tf === "string" ? !/name/.test(tf) : !JSON.stringify(tf).includes("name")) continue;
    try {
      m.setLayoutProperty(layer.id, "text-field", field);
    } catch {
      /* layer without text */
    }
  }
}

const MapLibreEngine = forwardRef<EngineHandle, EngineProps>(function MapLibreEngine(props, ref) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const extras = useRef<Marker[]>([]);
  const styleReady = useRef(false);
  const propsRef = useRef(props);
  propsRef.current = props;
  const index = useRef(makeIndex(props.points ?? []));

  const fitAll = (animate = true) => {
    const m = map.current;
    if (!m) return;
    const p = propsRef.current;
    const pts = [...(p.points ?? []), ...(p.user ? [p.user] : []), ...(p.origin ? [p.origin] : [])];
    if (pts.length > 1) {
      const b = new maplibregl.LngLatBounds();
      for (const x of pts) b.extend([x.lng, x.lat]);
      m.fitBounds(b, { padding: 56, maxZoom: 15, animate });
    } else if (pts.length === 1) m.jumpTo({ center: [pts[0].lng, pts[0].lat], zoom: 15 });
  };

  useImperativeHandle(ref, () => ({
    zoomBy: (d) => map.current?.easeTo({ zoom: map.current.getZoom() + d }),
    panTo: (p, z) => map.current?.easeTo({ center: [p.lng, p.lat], zoom: z ?? Math.max(map.current.getZoom(), 14) }),
    fit: () => fitAll(true),
  }));

  /* ── create once (the wrapper remounts the engine when theme/language change) ── */
  useEffect(() => {
    const p = propsRef.current;
    if (!box.current) return;
    if (!hasWebGL()) {
      p.onFail("no-webgl");
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      p.onFail("offline");
      return;
    }
    const c = p.center ?? p.user ?? p.origin ?? CAIRO;
    let failed = false;
    let ready = false;
    let m: MLMap;
    try {
      m = new maplibregl.Map({
        container: box.current,
        style: p.dark ? STYLE.dark : STYLE.light,
        center: [c.lng, c.lat],
        zoom: p.zoom ?? 12,
        minZoom: 5,
        maxZoom: 19,
        maxBounds: BOUNDS,
        attributionControl: false,
        cooperativeGestures: true,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        renderWorldCopies: false,
        locale: {
          "CooperativeGesturesHandler.WindowsHelpText": p.labels.coopWheel,
          "CooperativeGesturesHandler.MacHelpText": p.labels.coopWheelMac,
          "CooperativeGesturesHandler.MobileHelpText": p.labels.coopTouch,
        },
      });
    } catch {
      p.onFail("init");
      return;
    }
    map.current = m;
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.addControl(new maplibregl.AttributionControl({ compact: false, customAttribution: MAP_ATTRIBUTION.html }), propsRef.current.rtl ? "bottom-left" : "bottom-right");

    const fail = (why: string) => {
      if (failed || ready) return;
      failed = true;
      propsRef.current.onFail(why);
    };
    const timer = window.setTimeout(() => fail("tiles-timeout"), 12000);
    let errors = 0;
    m.on("error", (e) => {
      // the style or the first tiles failed → offline map; a stray tile/glyph hiccup, or anything later, is ignored
      errors++;
      if (!ready && (!styleReady.current || errors >= 4)) fail(String((e as unknown as { error?: { message?: string } }).error?.message ?? "error"));
    });
    m.on("load", () => {
      styleReady.current = true;
      localise(m, propsRef.current.lang);
      // user accuracy + route layers (filled in by the extras effect)
      m.addSource("sf-acc", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "sf-acc", type: "fill", source: "sf-acc", paint: { "fill-color": "#2f80ed", "fill-opacity": 0.14 } });
      m.addLayer({ id: "sf-acc-line", type: "line", source: "sf-acc", paint: { "line-color": "#2f80ed", "line-width": 1, "line-opacity": 0.5 } });
      m.addSource("sf-path", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "sf-path", type: "line", source: "sf-path", layout: { "line-cap": "round" }, paint: { "line-color": cssVar("--sf-brass", "#a8700c"), "line-width": 4, "line-dasharray": [2, 2] } });
      drawExtras();
      draw();
    });
    m.once("idle", () => {
      ready = true;
      window.clearTimeout(timer);
      if (!failed) propsRef.current.onReady();
    });

    if (p.fit) fitAll(false);
    m.on("moveend", () => draw());
    m.on("click", (e) => {
      const cb = propsRef.current;
      if ((e.originalEvent.target as HTMLElement | null)?.closest?.(".sf-pin, .sf-cluster")) return;
      if (cb.onPick) cb.onPick({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      else cb.onSelect?.(null);
    });
    // MapLibre measures its box; keep it in sync and fit once it has a real size
    let fitted = false;
    const ro = new ResizeObserver(() => {
      m.resize();
      if (propsRef.current.fit && !fitted && box.current && box.current.clientHeight > 0) {
        fitted = true;
        fitAll(false);
      }
    });
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      window.clearTimeout(timer);
      markers.current.forEach((x) => x.remove());
      extras.current.forEach((x) => x.remove());
      markers.current = [];
      extras.current = [];
      styleReady.current = false;
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── pins + clusters (HTML markers for what is on screen; ≤ a few hundred places) ── */
  const draw = () => {
    const m = map.current;
    if (!m) return;
    const p = propsRef.current;
    markers.current.forEach((x) => x.remove());
    markers.current = [];
    const byId = new Map((p.points ?? []).map((x) => [x.id, x]));
    const allHotels = !!p.points?.length && p.points.every((x) => x.kind === "hotel");
    const b = m.getBounds();
    const z = Math.round(m.getZoom());
    const pad = 0.2;
    const w = (b.getEast() - b.getWest()) * pad, h = (b.getNorth() - b.getSouth()) * pad;
    const feats =
      (p.points?.length ?? 0) <= 2
        ? (p.points ?? []).map((x) => ({ properties: { id: x.id } as { id?: string; cluster?: boolean; cluster_id?: number; point_count?: number }, geometry: { coordinates: [x.lng, x.lat] } }))
        : (index.current.getClusters([b.getWest() - w, b.getSouth() - h, b.getEast() + w, b.getNorth() + h], z) as { properties: { id?: string; cluster?: boolean; cluster_id?: number; point_count?: number }; geometry: { coordinates: number[] } }[]);
    for (const f of feats) {
      const [lng, lat] = f.geometry.coordinates;
      if (f.properties.cluster) {
        const n = f.properties.point_count ?? 0;
        const node = el(clusterHtml(n));
        if (allHotels) node.classList.add("sf-cluster-hotel");
        node.setAttribute("role", "button");
        node.setAttribute("tabindex", "0");
        node.setAttribute("aria-label", p.labels.cluster(n));
        node.title = p.labels.cluster(n);
        const go = (e: Event) => {
          e.stopPropagation();
          m.easeTo({ center: [lng, lat], zoom: Math.min(18, index.current.getClusterExpansionZoom(f.properties.cluster_id!)) });
        };
        node.addEventListener("click", go);
        node.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && go(e));
        markers.current.push(new maplibregl.Marker({ element: wrap(node), anchor: "center" }).setLngLat([lng, lat]).addTo(m));
      } else {
        const pt = byId.get(f.properties.id!);
        if (!pt) continue;
        const sel = pt.id === p.selectedId;
        const node = el(pinHtml(pt, sel));
        node.setAttribute("role", "button");
        node.setAttribute("tabindex", "0");
        node.setAttribute("aria-label", pt.label);
        node.title = pt.label;
        const pick = (e: Event) => {
          e.stopPropagation();
          propsRef.current.onSelect?.(pt.id);
        };
        node.addEventListener("click", pick);
        node.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && pick(e));
        const mk = new maplibregl.Marker({ element: wrap(node), anchor: "center" }).setLngLat([lng, lat]).addTo(m);
        if (sel) mk.getElement().style.zIndex = "5";
        markers.current.push(mk);
      }
    }
  };
  // markers are positioned by MapLibre; our pin markup centres itself, so give it a zero-size anchor box
  const wrap = (node: HTMLElement) => {
    const w = document.createElement("div");
    w.className = "sf-ml-marker";
    w.appendChild(node);
    return w;
  };

  useEffect(() => {
    index.current = makeIndex(props.points ?? []);
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.points, props.selectedId]);

  /* ── user dot, origin, path ── */
  const drawExtras = () => {
    const m = map.current;
    if (!m) return;
    const { user, origin, path, labels } = propsRef.current;
    extras.current.forEach((x) => x.remove());
    extras.current = [];
    if (origin && !user) {
      const n = el(originHtml);
      n.title = labels.home;
      extras.current.push(new maplibregl.Marker({ element: wrap(n), anchor: "center" }).setLngLat([origin.lng, origin.lat]).addTo(m));
    }
    if (user) {
      const n = el(userHtml);
      n.title = labels.you;
      const mk = new maplibregl.Marker({ element: wrap(n), anchor: "center" }).setLngLat([user.lng, user.lat]).addTo(m);
      mk.getElement().style.zIndex = "4";
      extras.current.push(mk);
    }
    if (!styleReady.current) return;
    (m.getSource("sf-acc") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: user?.accuracy && user.accuracy > 10 ? [circle(user.lat, user.lng, user.accuracy)] : [] });
    (m.getSource("sf-path") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: path && path.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: path.map((x) => [x.lng, x.lat]) } }] : [],
    });
  };
  useEffect(() => {
    drawExtras();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.user, props.origin, props.path, props.labels]);

  /* ── one-finger drag toggle ("move map") ── */
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (props.touchDrag) m.cooperativeGestures.disable();
    else m.cooperativeGestures.enable();
  }, [props.touchDrag]);

  /* ── follow the selected place ── */
  useEffect(() => {
    const m = map.current;
    const s = props.selectedId ? props.points?.find((p) => p.id === props.selectedId) : null;
    if (!m || !s) return;
    const b = m.getBounds();
    const w = (b.getEast() - b.getWest()) * 0.15, h = (b.getNorth() - b.getSouth()) * 0.15;
    if (!(s.lng > b.getWest() + w && s.lng < b.getEast() - w && s.lat > b.getSouth() + h && s.lat < b.getNorth() - h)) m.easeTo({ center: [s.lng, s.lat] });
  }, [props.selectedId, props.points]);

  // inline position: maplibre-gl.css (unlayered) sets `.maplibregl-map { position: relative }`, which beats Tailwind utilities
  return <div ref={box} style={{ position: "absolute", inset: 0 }} dir="ltr" data-engine="maplibre" />;
});

export default MapLibreEngine;
