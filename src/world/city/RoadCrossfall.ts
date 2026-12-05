import type { CityRoad } from './CityMapData';

/** Loading-time sampling; the generated ribbon is authoritative for tyre support. */
export function roadCrossfallAt(road: CityRoad, station: number): number {
  const profile = road.crossfall;
  if (!profile?.length) return 0;
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1]!, b = profile[i]!;
    if (station <= b.station) {
      const t = Math.max(0, Math.min(1, (station - a.station) / (b.station - a.station)));
      return a.slope + (b.slope - a.slope) * t;
    }
  }
  return profile.at(-1)!.slope;
}
