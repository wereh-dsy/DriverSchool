import type { CityPoint, RoadFunction } from '../world/city/CityMapData';
import { placeLabels, type LabelCandidate } from './LabelPlacer';
import { COLORS, ROAD_STYLES, roadStyle } from './theme';
import type { BaseMapModel, ChangeSet, Projection, RoadView } from './types';

export interface SvgExportOptions {
  scenarioName: string;
  exportedAt: string;
  studioVersion: string;
  width?: number;
}

interface Transform {
  scale: number;
  minX: number;
  minZ: number;
  pad: number;
}

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char]!));
}

function fmt(value: number): string {
  return (Math.round(value * 10) / 10).toString();
}

function projectedPath(points: readonly CityPoint[], transform: Transform): string {
  const parts: string[] = [];
  let lastX = Infinity, lastY = Infinity;
  for (const point of points) {
    const x = (point.x - transform.minX) * transform.scale + transform.pad;
    const y = (point.z - transform.minZ) * transform.scale + transform.pad;
    if (Math.abs(x - lastX) + Math.abs(y - lastY) < 0.6) continue;
    parts.push(`${parts.length ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`);
    lastX = x; lastY = y;
  }
  if (parts.length === 1) {
    const point = points[0]!;
    parts.push(`L${fmt((point.x - transform.minX) * transform.scale + transform.pad + 0.6)} ${fmt((point.z - transform.minZ) * transform.scale + transform.pad)}`);
  }
  return parts.join(' ');
}

function roadElevation(road: RoadView): number {
  let sum = 0;
  for (const point of road.points) sum += point.y ?? 0;
  return road.points.length ? sum / road.points.length : 0;
}

function roadTag(road: RoadView): string {
  return `data-road-id="${escapeXml(road.id)}"${road.status !== 'unchanged' ? ` data-plan-status="${road.status}"` : ''}`;
}

function sortRoads(roads: readonly RoadView[]): RoadView[] {
  return [...roads].sort((a, b) => {
    const order = ['local', 'frontage', 'collector', 'arterial', 'expressway', 'connector', 'ramp'];
    return order.indexOf(a.fn) - order.indexOf(b.fn) || a.length - b.length;
  });
}

export function buildPreviewSvg(base: BaseMapModel, projection: Projection, changes: ChangeSet, options: SvgExportOptions): string {
  const bounds = {
    minX: Math.min(base.bounds.minX, projection.bounds.minX),
    maxX: Math.max(base.bounds.maxX, projection.bounds.maxX),
    minZ: Math.min(base.bounds.minZ, projection.bounds.minZ),
    maxZ: Math.max(base.bounds.maxZ, projection.bounds.maxZ),
  };
  const spanX = Math.max(1, bounds.maxX - bounds.minX), spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
  const width = options.width ?? 2600;
  const height = Math.max(900, Math.min(2400, Math.round(width * spanZ / spanX)));
  const pad = 120;
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanZ);
  const transform: Transform = { scale, minX: bounds.minX, minZ: bounds.minZ, pad };
  const project = (point: CityPoint) => ({
    x: (point.x - transform.minX) * transform.scale + transform.pad,
    y: (point.z - transform.minZ) * transform.scale + transform.pad,
  });

  const roads = sortRoads(projection.roads);
  const casing: string[] = [];
  const surface: string[] = [];
  const extras: string[] = [];
  const deleted: string[] = [];
  const originalGhosts: string[] = [];
  const labels: LabelCandidate[] = [];

  for (const road of roads) {
    if (road.length < 0.5) continue;
    const style = roadStyle(road.fn);
    const strokeWidth = Math.max(style.minPixels, road.width * scale);
    const path = projectedPath(road.points, transform);
    if (!path) continue;
    const elevation = roadElevation(road);
    const enclosure = road.road.structure?.enclosure?.kind;
    const opacity = enclosure ? 0.72 : 1;
    if ((road.status === 'added' || road.status === 'modified') && road.geometryChanged) {
      const original = base.roadById.get(road.id);
      if (original) {
        originalGhosts.push(`<path ${roadTag(road)} d="${projectedPath(original.points, transform)}" fill="none" stroke="${road.status === 'added' ? COLORS.plannedAdd : COLORS.plannedModify}" stroke-opacity="0.5" stroke-width="${fmt(Math.max(0.6, strokeWidth * 0.5))}" stroke-dasharray="8 6"/>`);
      }
    }
    if (road.status !== 'unchanged') {
      const halo = road.status === 'added' ? COLORS.plannedAdd : COLORS.plannedModify;
      extras.push(`<path d="${path}" fill="none" stroke="${halo}" stroke-opacity="0.35" stroke-width="${fmt(strokeWidth + Math.max(4, strokeWidth * 0.6))}" stroke-linejoin="round" stroke-linecap="round"/>`);
    }
    if (elevation > 3 || road.road.elevationMode === 'elevated') {
      extras.push(`<path d="${path}" fill="none" stroke="#000" stroke-opacity="0.45" stroke-width="${fmt(strokeWidth + 2.4)}" transform="translate(2.4 3.2)" stroke-linejoin="round"/>`);
    }
    casing.push(`<path d="${path}" fill="none" stroke="${style.casing}" stroke-width="${fmt(strokeWidth + 1.4)}" stroke-linejoin="round" stroke-linecap="round"/>`);
    surface.push(`<path ${roadTag(road)} d="${path}" fill="none" stroke="${style.color}" stroke-opacity="${opacity}" stroke-width="${fmt(strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"/>`);
    if (enclosure) {
      extras.push(`<path d="${path}" fill="none" stroke="#e8f4ff" stroke-opacity="0.35" stroke-width="${fmt(Math.max(0.7, strokeWidth * 0.28))}" stroke-dasharray="7 6" stroke-linejoin="round"/>`);
    }
    if (road.named) {
      labels.push({
        id: `road:${road.id}`, text: road.name, points: road.points, kind: 'road',
        priority: road.fn === 'expressway' ? 100 : road.fn === 'arterial' ? 85 : road.fn === 'collector' ? 65 : road.fn === 'ramp' ? 55 : 40,
        minLengthPixels: road.fn === 'local' ? 120 : 60, maxLabels: road.fn === 'expressway' ? 3 : 2,
      });
    }
  }

  for (const road of projection.deletedRoads) {
    const path = projectedPath(road.points, transform);
    if (path) deleted.push(`<path ${roadTag(road)} d="${path}" fill="none" stroke="${COLORS.plannedDelete}" stroke-opacity="0.85" stroke-width="${fmt(Math.max(1, road.width * scale))}" stroke-dasharray="10 6"/>`);
  }
  for (const road of projection.roads) {
    if (road.status === 'modified' && !road.geometryChanged) {
      const path = projectedPath(road.points, transform);
      if (path) extras.push(`<path ${roadTag(road)} d="${path}" fill="none" stroke="${COLORS.plannedModify}" stroke-opacity="0.8" stroke-width="1.4" stroke-dasharray="2 4"/>`);
    }
  }

  const junctionParts: string[] = [];
  for (const junction of projection.junctions) {
    if (junction.outline.length < 3) continue;
    const path = junction.outline.map((point, index) => {
      const screen = project(point);
      return `${index ? 'L' : 'M'}${fmt(screen.x)} ${fmt(screen.y)}`;
    }).join(' ') + ' Z';
    junctionParts.push(`<path d="${path}" fill="${COLORS.junction}" fill-opacity="0.9" stroke="${COLORS.junctionOutline}" stroke-width="0.7"/>`);
  }

  const signalParts: string[] = [];
  const signParts: string[] = [];
  const streetlightParts: string[] = [];
  const markingParts: string[] = [];
  const crossingParts: string[] = [];
  for (const signal of projection.signals) {
    if (signal.status === 'deleted') continue;
    const screen = project(signal.position);
    const changed = signal.status !== 'unchanged';
    const color = signal.status === 'added' ? COLORS.plannedAdd : signal.status === 'modified' ? COLORS.plannedModify : COLORS.signal;
    signalParts.push(`<circle cx="${fmt(screen.x)}" cy="${fmt(screen.y)}" r="${changed ? 2.6 : 2}" fill="${color}" stroke="#151b21" stroke-width="0.6" data-signal-id="${escapeXml(signal.id)}"/>`);
  }
  for (const sign of projection.signs) {
    if (sign.status === 'deleted') continue;
    const screen = project(sign.position);
    const color = sign.status === 'added' ? COLORS.plannedAdd : sign.status === 'modified' ? COLORS.plannedModify : COLORS.sign;
    signParts.push(`<rect x="${fmt(screen.x - 1.2)}" y="${fmt(screen.y - 1.2)}" width="2.4" height="2.4" fill="${color}" fill-opacity="0.9" stroke="#101820" stroke-width="0.4" data-sign-id="${escapeXml(sign.id)}"/>`);
  }

  for (const light of projection.streetlights) {
    const screen = project(light.position);
    const hx = Math.sin(light.heading), hz = -Math.cos(light.heading);
    streetlightParts.push(`<g data-streetlight-id="${escapeXml(light.id)}"><line x1="${fmt(screen.x)}" y1="${fmt(screen.y)}" x2="${fmt(screen.x + hx * 4)}" y2="${fmt(screen.y + hz * 4)}" stroke="#ffcf6b" stroke-width="1"/><circle cx="${fmt(screen.x + hx * 4)}" cy="${fmt(screen.y + hz * 4)}" r="1.8" fill="#ffcf6b"/></g>`);
  }
  for (const marking of projection.markings) {
    const screen = project(marking.position);
    const half = Math.max(3, marking.length * scale);
    const rx = Math.cos(marking.heading), rz = Math.sin(marking.heading);
    const hx = Math.sin(marking.heading), hz = -Math.cos(marking.heading);
    if (marking.kind === 'arrow') {
      markingParts.push(`<g data-marking-id="${escapeXml(marking.id)}"><line x1="${fmt(screen.x - hx * half)}" y1="${fmt(screen.y - hz * half)}" x2="${fmt(screen.x + hx * half)}" y2="${fmt(screen.y + hz * half)}" stroke="#f2f5f8" stroke-width="1.6"/><path d="M${fmt(screen.x + hx * half)} ${fmt(screen.y + hz * half)} L${fmt(screen.x + hx * half - hx * 7 - rx * 4)} ${fmt(screen.y + hz * half - hz * 7 - rz * 4)} L${fmt(screen.x + hx * half - hx * 7 + rx * 4)} ${fmt(screen.y + hz * half - hz * 7 + rz * 4)} Z" fill="#f2f5f8"/></g>`);
    } else if (marking.kind === 'crosswalk') {
      const stripes = [-2, -1, 0, 1, 2].map(offset => `<line x1="${fmt(screen.x + rx * offset * 3 - hx * half)}" y1="${fmt(screen.y + rz * offset * 3 - hz * half)}" x2="${fmt(screen.x + rx * offset * 3 + hx * half)}" y2="${fmt(screen.y + rz * offset * 3 + hz * half)}" stroke="#f2f5f8" stroke-width="1.2"/>`).join('');
      markingParts.push(`<g data-marking-id="${escapeXml(marking.id)}">${stripes}</g>`);
    } else {
      markingParts.push(`<line data-marking-id="${escapeXml(marking.id)}" x1="${fmt(screen.x - rx * half)}" y1="${fmt(screen.y - rz * half)}" x2="${fmt(screen.x + rx * half)}" y2="${fmt(screen.y + rz * half)}" stroke="#f2f5f8" stroke-width="${marking.kind === 'stop-line' ? 3 : 1.4}"/>`);
    }
  }
  for (const crossing of projection.crossings) {
    const screen = project(crossing.point);
    const color = crossing.mode === 'at-grade' ? COLORS.plannedModify : crossing.mode === 'grade-separated' ? '#7dd3fc' : '#c084fc';
    crossingParts.push(`<g data-crossing-id="${escapeXml(crossing.id)}"><circle cx="${fmt(screen.x)}" cy="${fmt(screen.y)}" r="4" fill="#0b1116" stroke="${color}" stroke-width="1.4"/><text x="${fmt(screen.x)}" y="${fmt(screen.y + 2)}" text-anchor="middle" fill="${color}" font-size="7">${crossing.mode === 'at-grade' ? '+' : crossing.mode === 'grade-separated' ? '=' : '?'}</text></g>`);
  }

  const annotationParts: string[] = [];
  for (const annotation of projection.annotations) {
    const color = annotation.color ?? COLORS.annotation;
    if (annotation.kind === 'region' && annotation.points.length >= 3) {
      const path = annotation.points.map((point, index) => {
        const screen = project(point);
        return `${index ? 'L' : 'M'}${fmt(screen.x)} ${fmt(screen.y)}`;
      }).join(' ') + ' Z';
      annotationParts.push(`<path d="${path}" fill="${color}" fill-opacity="0.14" stroke="${color}" stroke-width="1.6" stroke-dasharray="9 5"/>`);
      const center = annotation.points.reduce((sum, point) => ({ x: sum.x + point.x / annotation.points.length, z: sum.z + point.z / annotation.points.length }), { x: 0, z: 0 });
      const screen = project({ x: center.x, z: center.z });
      annotationParts.push(`<text x="${fmt(screen.x)}" y="${fmt(screen.y)}" fill="${color}" font-size="15" font-weight="600" text-anchor="middle" paint-order="stroke" stroke="#0b1116" stroke-width="4">${escapeXml(annotation.text || annotation.intent || '批注')}</text>`);
    } else if (annotation.points.length) {
      const screen = project(annotation.points[0]!);
      annotationParts.push(`<g transform="translate(${fmt(screen.x)} ${fmt(screen.y)})"><circle r="5" fill="${color}" fill-opacity="0.3" stroke="${color}" stroke-width="1.5"/><path d="M0 -9 L0 9 M-9 0 L9 0" stroke="${color}" stroke-width="1.2"/><text x="9" y="-8" fill="${color}" font-size="14" paint-order="stroke" stroke="#0b1116" stroke-width="4">${escapeXml(annotation.text || annotation.intent || '批注')}</text></g>`);
    }
  }

  const landmarks = base.map.environment.landmarks ?? [];
  for (const landmark of landmarks) {
    labels.push({ id: `landmark:${landmark.id}`, text: landmark.name, points: [landmark.position], kind: 'landmark', priority: 30, offset: { x: 0, y: -8 } });
  }
  const placed = placeLabels(labels, point => project(point), {
    width, height, fontSize: Math.max(11, Math.round(width / 210)), maxLabels: 260, padding: 16,
  });
  const labelParts = placed.map(label => {
    const angle = Math.round(label.angle * 1800 / Math.PI) / 10;
    return `<text x="0" y="0" transform="translate(${fmt(label.x)} ${fmt(label.y)}) rotate(${angle})" fill="${label.kind === 'landmark' ? COLORS.landmark : COLORS.name}" font-size="${Math.max(11, Math.round(width / 210))}" font-weight="${label.kind === 'landmark' ? 500 : 600}" text-anchor="middle" paint-order="stroke" stroke="${COLORS.nameHalo}" stroke-width="3.4" stroke-linejoin="round" opacity="${label.kind === 'landmark' ? 0.75 : 0.95}">${escapeXml(label.text)}</text>`;
  });

  const corridors = base.map.environment.corridors ?? [];
  const contextParts = corridors.map(corridor => {
    const path = projectedPath(corridor.centerline, transform);
    if (!path) return '';
    const water = corridor.kind === 'waterway';
    return `<path d="${path}" fill="none" stroke="${water ? COLORS.water : COLORS.rail}" stroke-width="${fmt(Math.max(1, corridor.width * scale))}" stroke-opacity="${water ? 0.9 : 0.7}" ${water ? '' : 'stroke-dasharray="12 6"'}/>`;
  }).join('');

  const gridParts: string[] = [];
  const gridStep = spanX > 40000 ? 5000 : spanX > 12000 ? 2000 : 1000;
  for (let x = Math.ceil(bounds.minX / gridStep) * gridStep; x < bounds.maxX; x += gridStep) {
    const screen = project({ x, z: bounds.minZ });
    gridParts.push(`<line x1="${fmt(screen.x)}" y1="${pad}" x2="${fmt(screen.x)}" y2="${fmt(height - pad)}" stroke="${COLORS.grid}" stroke-width="0.6"/>`);
    gridParts.push(`<text x="${fmt(screen.x + 4)}" y="${height - pad + 16}" fill="#546778" font-size="11">${x}</text>`);
  }
  for (let z = Math.ceil(bounds.minZ / gridStep) * gridStep; z < bounds.maxZ; z += gridStep) {
    const screen = project({ x: bounds.minX, z });
    gridParts.push(`<line x1="${pad}" y1="${fmt(screen.y)}" x2="${width - pad}" y2="${fmt(screen.y)}" stroke="${COLORS.grid}" stroke-width="0.6"/>`);
    gridParts.push(`<text x="${pad - 8}" y="${fmt(screen.y - 4)}" fill="#546778" font-size="11" text-anchor="end">${z}</text>`);
  }

  const legendRows = (['expressway', 'arterial', 'collector', 'local', 'ramp'] as RoadFunction[]).map((fn, index) => {
    const style = ROAD_STYLES[fn];
    return `<g transform="translate(0 ${index * 22})"><line x1="0" y1="0" x2="30" y2="0" stroke="${style.color}" stroke-width="4"/><text x="38" y="4" fill="#c9d6e2" font-size="13">${style.label}</text></g>`;
  });
  const legendX = width - pad - 210, legendY = height - pad - 230;
  const summary = changes.summary;
  const legend = `<g transform="translate(${legendX} ${legendY})">
    <rect x="-14" y="-28" width="230" height="252" rx="8" fill="#0b1116" fill-opacity="0.82" stroke="#2d3f4d"/>
    <text x="0" y="-8" fill="#e7f0f7" font-size="15" font-weight="700">图例 · Legend</text>
    ${legendRows.join('')}
    <g transform="translate(0 124)">
      <line x1="0" y1="0" x2="30" y2="0" stroke="${COLORS.plannedAdd}" stroke-width="4"/><text x="38" y="4" fill="#c9d6e2" font-size="13">规划新增 (${summary.roadsAdded})</text>
      <line x1="0" y1="22" x2="30" y2="22" stroke="${COLORS.plannedModify}" stroke-width="4" stroke-dasharray="3 3"/><text x="38" y="26" fill="#c9d6e2" font-size="13">规划修改 (${summary.roadsModified})</text>
      <line x1="0" y1="44" x2="30" y2="44" stroke="${COLORS.plannedDelete}" stroke-width="4" stroke-dasharray="8 5"/><text x="38" y="48" fill="#c9d6e2" font-size="13">规划删除 (${summary.roadsDeleted})</text>
      <circle cx="8" cy="67" r="3.4" fill="${COLORS.signal}"/><text x="38" y="71" fill="#c9d6e2" font-size="13">信号灯 (${projection.stats.signals})</text>
      <rect x="6" y="86" width="5" height="5" fill="${COLORS.sign}"/><text x="38" y="92" fill="#c9d6e2" font-size="13">交通标志 (${projection.stats.signs})</text>
      <rect x="4" y="106" width="12" height="8" fill="${COLORS.junction}" stroke="${COLORS.junctionOutline}" stroke-width="0.8"/><text x="38" y="114" fill="#c9d6e2" font-size="13">路口 (${projection.junctions.length})</text>
    </g>
  </g>`;

  const northX = width - pad - 40, northY = pad + 40;
  const north = `<g transform="translate(${northX} ${northY})"><circle r="22" fill="#0b1116" fill-opacity="0.7" stroke="#3d5568"/><path d="M0 -15 L7 9 L0 4 L-7 9 Z" fill="#dceaf5"/><text x="0" y="22" text-anchor="middle" fill="#9fb4c5" font-size="10">N</text></g>`;
  const scaleBarMetres = spanX > 20000 ? 5000 : spanX > 6000 ? 2000 : 500;
  const scaleBar = `<g transform="translate(${pad} ${height - pad + 44})"><line x1="0" y1="0" x2="${fmt(scaleBarMetres * scale)}" y2="0" stroke="#c9d6e2" stroke-width="2"/><line x1="0" y1="-5" x2="0" y2="5" stroke="#c9d6e2"/><line x1="${fmt(scaleBarMetres * scale)}" y1="-5" x2="${fmt(scaleBarMetres * scale)}" y2="5" stroke="#c9d6e2"/><text x="${fmt(scaleBarMetres * scale / 2)}" y="-8" text-anchor="middle" fill="#9fb4c5" font-size="12">${scaleBarMetres} m</text></g>`;

  const title = `<g transform="translate(${pad} ${pad + 20})">
    <text x="0" y="0" fill="#f2f7fb" font-size="28" font-weight="700">${escapeXml(base.meta.name)} · 规划预览</text>
    <text x="0" y="28" fill="#9fb4c5" font-size="15">方案：${escapeXml(options.scenarioName)}　底图 v${base.meta.version}　道路 ${projection.stats.plannedRoads}/${projection.stats.baseRoads}　导出 ${escapeXml(options.exportedAt)}</text>
    <text x="0" y="50" fill="#6f8596" font-size="12">base ${escapeXml(base.meta.sha256.slice(0, 16))}…　studio ${escapeXml(options.studioVersion)}　蓝色虚线框为规划批注区域</text>
  </g>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(base.meta.name)} 规划预览">
<title>${escapeXml(base.meta.name)} · ${escapeXml(options.scenarioName)}</title>
<desc>DriverSchool CityMap Studio exported preview. Base ${escapeXml(base.meta.sha256)}.</desc>
<rect width="${width}" height="${height}" fill="${COLORS.background}"/>
${gridParts.join('\n')}
${contextParts}
<g id="junctions">${junctionParts.join('\n')}</g>
<g id="road-casing">${casing.join('\n')}</g>
<g id="roads">${surface.join('\n')}</g>
<g id="road-extras">${extras.join('\n')}</g>
<g id="original-geometry">${originalGhosts.join('\n')}</g>
<g id="deleted-roads">${deleted.join('\n')}</g>
<g id="signs">${signParts.join('\n')}</g>
<g id="signals">${signalParts.join('\n')}</g>
<g id="streetlights">${streetlightParts.join('\n')}</g>
<g id="planned-markings">${markingParts.join('\n')}</g>
<g id="crossings">${crossingParts.join('\n')}</g>
<g id="annotations">${annotationParts.join('\n')}</g>
<g id="labels">${labelParts.join('\n')}</g>
${north}
${scaleBar}
${legend}
${title}
</svg>
`;
}