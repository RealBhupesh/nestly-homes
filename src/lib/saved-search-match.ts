// Pure matcher used by the saved-search alert cron. Mirrors the /search page
// filters (see searchParamsToFilters + public-listings.functions.ts) so an
// alert never fires for a listing the saved search itself would not show.
import { searchParamsToFilters } from "@/lib/listings-data";

export interface SavedSearchMatchParams {
  mode?: string;
  q?: string;
  type?: string;
  min?: number;
  max?: number;
  beds?: number;
  furn?: string;
  lat?: number;
  lng?: number;
  radius?: number;
  label?: string;
}

export interface MatchableListing {
  title: string;
  city: string;
  address_line: string;
  price_amount: number;
  mode: string;
  property_type: string;
  furnishing: string;
  bedrooms?: number | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Default radius the search page uses around a picked place. */
const DEFAULT_RADIUS_KM = 4;

export function matchesSavedSearch(l: MatchableListing, p: SavedSearchMatchParams): boolean {
  const f = searchParamsToFilters({
    mode: p.mode,
    q: p.q,
    type: p.type,
    furn: p.furn,
    min: Number(p.min) || 0,
    max: Number(p.max) || 0,
    beds: Number(p.beds) || 0,
  });
  if (f.mode && l.mode !== f.mode) return false;
  if (f.propertyTypes.length > 0 && !(f.propertyTypes as string[]).includes(l.property_type))
    return false;
  if (f.furnishing && l.furnishing !== f.furnishing) return false;
  const price = Number(l.price_amount);
  if (f.minPrice && price < f.minPrice) return false;
  if (f.maxPrice && price > f.maxPrice) return false;
  if (f.beds && Number(l.bedrooms ?? 0) < f.beds) return false;

  const lat = Number(p.lat);
  const lng = Number(p.lng);
  const hasPlace = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
  if (hasPlace) {
    // A place pin replaces the free-text query (the search page geo-filters instead).
    if (l.latitude == null || l.longitude == null) return false;
    const radius = Number(p.radius) > 0 ? Number(p.radius) : DEFAULT_RADIUS_KM;
    return distanceKm({ lat, lng }, { lat: l.latitude, lng: l.longitude }) <= radius;
  }
  if (f.q) {
    const hay = `${l.title} ${l.city} ${l.address_line}`.toLowerCase();
    if (!hay.includes(f.q.toLowerCase())) return false;
  }
  return true;
}
