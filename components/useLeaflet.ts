'use client';
import { useEffect, useState, type RefObject } from 'react';
import type * as Leaflet from 'leaflet';

export type LeafletApi = { L: typeof Leaflet; map: Leaflet.Map };

export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

/**
 * Creates a Leaflet map (OpenStreetMap tiles, visible attribution) inside `ref` once, client-side only.
 * Leaflet touches `window`, so it is imported lazily here instead of at module load.
 */
export function useLeaflet(ref: RefObject<HTMLDivElement | null>, center: [number, number], zoom: number): LeafletApi | null {
  const [api, setApi] = useState<LeafletApi | null>(null);
  useEffect(() => {
    let map: Leaflet.Map | null = null;
    let alive = true;
    (async () => {
      const L = (await import('leaflet')).default;
      if (!alive || !ref.current) return;
      map = L.map(ref.current, { preferCanvas: true, zoomControl: true, scrollWheelZoom: true }).setView(center, zoom);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(map);
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>');
      setApi({ L, map });
    })();
    return () => {
      alive = false;
      map?.remove();
    };
    // The map is created once; callers move it with map.setView / fitBounds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return api;
}

/** Escape text for Leaflet popups (they take HTML). */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
