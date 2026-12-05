import { signalConfigOf } from './JunctionPresets';
import { roadSpecAt } from './RoadSpecifications';
import type { CityProject, Junction, JunctionApproach, RoadPresetId, SignalGroupTiming } from './types';

export interface SignalGroupPlan extends SignalGroupTiming {
  id: string;
  heading: number;
  roadIds: string[];
  label: string;
  manual: boolean;
}
export type SignalMovement = 'circular' | 'through' | 'left';
export interface SignalPhase {
  group: string;
  movement: SignalMovement;
  color: 'green' | 'yellow' | 'red';
  duration: number;
}
export interface JunctionSignalPlan {
  groups: SignalGroupPlan[];
  phases: SignalPhase[];
  cycleSeconds: number;
}
export interface SignalHeadState { color: 'red' | 'yellow' | 'green'; seconds: number }

// Project defaults follow the road class, without lane-count bonuses or legacy multipliers.
const THROUGH_SECONDS: Record<RoadPresetId, number> = { highway: 30, expressway: 30, arterial: 30, secondary: 20, service: 15, local: 15, ramp: 15, special: 15 };
const axisAngle = (heading: number) => ((heading % Math.PI) + Math.PI) % Math.PI;
const sameAxis = (a: number, b: number) => Math.abs(Math.cos(a - b)) > Math.cos(Math.PI / 6);

export function buildJunctionSignalPlan(project: CityProject, junction: Junction): JunctionSignalPlan {
  const group=project.serviceJunctionGroups?.find(g=>g.junctionIds.includes(junction.id));
  if(group){const members=project.junctions.filter(j=>group.junctionIds.includes(j.id)),leader=members.find(j=>j.id===group.signalLeaderId)??junction;junction={...junction,signalConfig:leader.signalConfig,approaches:members.flatMap(j=>j.approaches)};}
  const config = signalConfigOf(junction.signalConfig);
  const axes: Array<{ heading: number; roadIds: Set<string> }> = [];
  for (const approach of [...junction.approaches].sort((a, b) => axisAngle(a.heading) - axisAngle(b.heading))) {
    // A compound crossing serializes directed flows. Opposite approaches must
    // not share a left-turn phase across the two closely spaced nodes.
    let axis = axes.find(item => group ? Math.cos(item.heading-approach.heading)>.866 : sameAxis(item.heading, approach.heading));
    if (!axis) { axis = { heading: group?approach.heading:axisAngle(approach.heading), roadIds: new Set() }; axes.push(axis); }
    axis.roadIds.add(approach.roadId);
  }
  const groups: SignalGroupPlan[] = axes.map((axis, index) => {
    const roadIds = [...axis.roadIds].sort(), baseKey=JSON.stringify(roadIds);
    const key = axes.filter(a=>JSON.stringify([...a.roadIds].sort())===baseKey).length>1 ? `${baseKey}:axis:${index}` : baseKey;
    const roads = roadIds.flatMap(id => project.roads.filter(road => road.id === id).map(road => roadSpecAt(road, junction.approaches.find(a => a.roadId === id)?.t ?? 0.5)));
    const throughSeconds = Math.max(15, ...roads.map(road => THROUGH_SECONDS[road.presetId] ?? 15));
    const override = config.timings.find(item => item.key === key) ?? (group?config.timings.find(item=>item.key===baseKey):undefined);
    return { id: String.fromCharCode(65 + index), key, heading: axis.heading, roadIds,
      label: roads.map(road => road.name).join(' / '), manual: !!override,
      circularSeconds: override?.circularSeconds ?? throughSeconds,
      throughSeconds: override?.throughSeconds ?? throughSeconds,
      leftSeconds: override?.leftSeconds ?? 10,
    };
  });
  const phases: SignalPhase[] = [];
  if (junction.signalized) for (const group of groups) {
    const movements: SignalMovement[] = config.headStyle === 'circular' ? ['circular'] : ['through', 'left'];
    for (const movement of movements) {
      phases.push({ group: group.id, movement, color: 'green', duration: movement === 'circular' ? group.circularSeconds : movement === 'through' ? group.throughSeconds : group.leftSeconds });
      phases.push({ group: group.id, movement, color: 'yellow', duration: config.yellowSeconds });
      phases.push({ group: group.id, movement, color: 'red', duration: config.allRedSeconds });
    }
  }
  return { groups, phases, cycleSeconds: phases.reduce((sum, phase) => sum + phase.duration, 0) };
}

export function signalGroupForApproach(plan: JunctionSignalPlan, approach: JunctionApproach): string {
  return plan.groups.find(group => group.roadIds.includes(approach.roadId) && Math.cos(group.heading-approach.heading)>.866)?.id
    ?? plan.groups.find(group=>group.roadIds.includes(approach.roadId)&&sameAxis(group.heading,approach.heading))?.id ?? '';
}

export function signalHeadStateAt(plan: JunctionSignalPlan, group: string, movement: SignalMovement, timeSeconds: number): SignalHeadState {
  if (!plan.cycleSeconds) return { color: 'red', seconds: 0 };
  let time = ((timeSeconds % plan.cycleSeconds) + plan.cycleSeconds) % plan.cycleSeconds;
  let activeIndex = 0;
  while (activeIndex < plan.phases.length - 1 && time >= plan.phases[activeIndex]!.duration) time -= plan.phases[activeIndex++]!.duration;
  const active = plan.phases[activeIndex]!;
  let remaining = active.duration - time;
  if (active.group === group && active.movement === movement && active.color !== 'red') return { color: active.color, seconds: Math.max(1, Math.ceil(remaining)) };
  for (let offset = 1; offset <= plan.phases.length; offset++) {
    const phase = plan.phases[(activeIndex + offset) % plan.phases.length]!;
    if (phase.group === group && phase.movement === movement && phase.color === 'green') return { color: 'red', seconds: Math.max(1, Math.ceil(remaining)) };
    remaining += phase.duration;
  }
  return { color: 'red', seconds: 0 };
}
