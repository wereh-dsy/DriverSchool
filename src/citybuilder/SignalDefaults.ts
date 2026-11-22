import { defaultSignalHeadStyle, signalConfigOf } from './JunctionPresets';
import { roadSpecAt } from './RoadSpecifications';
import { buildJunctionSignalPlan, signalGroupForApproach } from './SignalTiming';
import type { CityProject } from './types';

/** One-time reset requested for all existing plans, including manually timed/locked signals. */
export function migrateSignalDefaults(project: CityProject): boolean {
  const styleChanged = project.signalStyleVersion !== 1;
  if (styleChanged) {
    for (const junction of project.junctions ?? []) {
      if (junction.signalStyleSource === 'manual') continue;
      const grades = junction.approaches.flatMap(a => { const road=project.roads.find(r=>r.id===a.roadId);return road?[roadSpecAt(road,a.t).presetId]:[]; });
      junction.signalConfig = signalConfigOf({...junction.signalConfig,headStyle:defaultSignalHeadStyle(grades)});
      junction.signalStyleSource = 'auto';
      for (const signal of project.signals ?? []) if (signal.junctionId===junction.id) signal.headStyle=junction.signalConfig.headStyle;
    }
    project.signalStyleVersion=1;
  }
  if (project.signalTimingVersion === 1) { if(styleChanged)project.revision++; return styleChanged; }
  const junctions = new Map((project.junctions ?? []).map(junction => [junction.id,junction]));
  for (const junction of junctions.values()) {
    junction.signalConfig = signalConfigOf({ ...junction.signalConfig, countdown:true, timings:[], timingScale:1, yellowSeconds:3, allRedSeconds:1 });
  }
  for (const junction of junctions.values()) {
    if (!junction.approaches?.length) continue;
    const plan = buildJunctionSignalPlan(project,junction);
    for (const signal of project.signals ?? []) if (signal.junctionId === junction.id) {
      signal.headStyle = junction.signalConfig!.headStyle; signal.countdown = true;
      const approach = junction.approaches.filter(a => a.roadId === signal.roadId).sort((a,b) => Math.abs(a.t-signal.approachT)-Math.abs(b.t-signal.approachT))[0];
      if (approach) signal.group = signalGroupForApproach(plan,approach);
    }
  }
  for (const signal of project.signals ?? []) signal.countdown = true;
  project.signalTimingVersion = 1;
  project.revision = (project.revision ?? 1) + 1;
  return true;
}
