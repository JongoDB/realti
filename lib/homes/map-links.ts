// docs/specs/property-map.md (RLT-190, A1): keyless Google Maps URLs for a home. Pure: no
// request is made here or on page load; the person's own browser opens the link.
export type MapPoint = { latitude: number; longitude: number };
// With a point: Satellite view and Traffic. With only an address: one search link, because
// Google's search form takes no basemap or layer (Darlene L on #107).
export type MapLinks = { kind: "layers"; satellite: string; traffic: string } | { kind: "search"; search: string };

const mapsBase = "https://www.google.com/maps";

function validPoint(point: MapPoint | null): point is MapPoint {
  return !!point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude) && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
}

export function mapLinks({ point, address }: { point: MapPoint | null; address: string | null }): MapLinks | null {
  if (validPoint(point)) {
    // Six decimals is about 10 cm; Google expects the comma encoded as %2C.
    const center = `${point.latitude.toFixed(6)}%2C${point.longitude.toFixed(6)}`;
    const map = `${mapsBase}/@?api=1&map_action=map&center=${center}`;
    return { kind: "layers", satellite: `${map}&zoom=18&basemap=satellite`, traffic: `${map}&zoom=15&layer=traffic` };
  }
  if (point) return null;
  const query = address?.trim();
  if (!query) return null;
  return { kind: "search", search: `${mapsBase}/search/?api=1&query=${encodeURIComponent(query)}` };
}
