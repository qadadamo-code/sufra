/**
 * شاشة الكاشير بعرض كامل + تكبير وتصغير (Saqr 2026-12-09): per device (localStorage). Wide hides the side menu and the
 * top bar on /pos and drops the page margins; zoom scales the whole cashier screen (text, buttons and icons together).
 */
import { useSyncExternalStore } from "react";

const WIDE = "westeros.pos.wide";
const ZOOM = "westeros.pos.zoom";
const subs = new Set<() => void>();
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } subs.forEach((f) => f()); };

export const ZOOMS = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5];
export const getWide = () => read(WIDE) === "1";
export const getZoom = () => { const z = Number(read(ZOOM)); return ZOOMS.includes(z) ? z : 1; };
export const setWide = (on: boolean) => write(WIDE, on ? "1" : "0");
export const stepZoom = (dir: 1 | -1) => { const i = ZOOMS.indexOf(getZoom()); write(ZOOM, String(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))])); };
export const resetZoom = () => write(ZOOM, "1");

const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const usePosWide = () => useSyncExternalStore(sub, getWide, () => false);
export const usePosZoom = () => useSyncExternalStore(sub, getZoom, () => 1);
