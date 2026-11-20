import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const projectRoot = process.cwd();
const outputDir = join(projectRoot, 'artifacts', 'citymap-corridor-analysis');
mkdirSync(outputDir, { recursive: true });
const tempModule = join(projectRoot, '.tmp-corridor-analysis.mjs');

const entry = `
import { readFileSync, writeFileSync } from 'node:fs';
import { loadCityMap } from './src/world/city/CityMapLoader';
import { buildBaseModel } from './src/citymap/MapDataAdapter';
import { buildProjection, createScenario } from './src/citymap/PlanningLayer';
import { buildCorridorModel } from './src/citymap/CorridorBuilder';

const mapPath = 'src/world/regional/regional-main.json';
const raw = readFileSync(mapPath, 'utf8');
const map = loadCityMap(JSON.parse(raw));
const meta = { key: 'regional-main', path: mapPath, name: map.name, version: map.version, schemaVersion: map.schemaVersion ?? 2, sha256: 'analysis-' + raw.length, sizeBytes: raw.length };
const base = buildBaseModel(map, meta);
const scenario = createScenario(base, '路网连续性只读分析', '自动分析，不写入原始地图。');
const projection = buildProjection(base, scenario);
const model = buildCorridorModel(base, projection);
const report = {
  generatedAt: new Date().toISOString(),
  map: { id: map.id, name: map.name, version: map.version, schemaVersion: map.schemaVersion, roads: base.roads.length, junctions: base.junctions.length, links: base.links.length },
  stats: model.stats,
  corridors: model.corridors,
  seams: model.seams,
  issues: model.issues,
  nodes: model.nodes,
};
writeFileSync(${JSON.stringify(join(outputDir, 'corridor-analysis.json'))}, JSON.stringify(report, null, 2));
writeFileSync(${JSON.stringify(join(outputDir, 'corridor-analysis.md'))}, reportMarkdown(report));
writeFileSync(${JSON.stringify(join(outputDir, 'corridor-analysis.svg'))}, renderSvg(report, base, model));
console.log(JSON.stringify({ stats: report.stats, output: ${JSON.stringify(outputDir)} }));

function reportMarkdown(report) {
  const s = report.stats;
  const lines = [];
  lines.push('# 清江市道路连续性只读分析');
  lines.push('');
  lines.push('- 地图：' + report.map.name + ' v' + report.map.version);
  lines.push('- 道路 Segment：' + report.map.roads);
  lines.push('- 路口：' + report.map.junctions + '；显式 roadLinks：' + report.map.links);
  lines.push('- 自动组织 Corridor：' + s.corridors + '（多段 corridor ' + s.multiSegmentCorridors + '，最长 ' + s.maxSegments + ' 段）');
  lines.push('- 内部接缝：' + s.internalSeams + '；连续 ' + s.continuous + '，折角 ' + s.kinks + '，断口 ' + s.gaps + '，错位 ' + s.offsets + '，不同层 ' + s.gradeSeparated);
  lines.push('- 置信度：高 ' + s.highConfidence + ' / 中 ' + s.mediumConfidence + ' / 低 ' + s.lowConfidence);
  lines.push('- 近邻未连接候选：' + s.nearMisses + '；同名但不连续：' + s.sameNameDisconnected);
  lines.push('');
  lines.push('## 最长逻辑道路');
  for (const c of [...report.corridors].sort((a,b)=>b.segmentCount-a.segmentCount).slice(0,15)) {
    lines.push('- ' + (c.name || '(未命名)') + ' · ' + c.segmentCount + ' 段 · ' + c.length.toFixed(0) + ' m · ' + c.status + ' · 置信度 ' + c.confidence.toFixed(2));
  }
  lines.push('');
  lines.push('## 待处理示例');
  const issues = report.issues.filter(i => i.severity !== 'info').slice(0,30);
  if (!issues.length) lines.push('无高优先级问题。');
  for (const issue of issues) lines.push('- ' + issue.severity + ' · ' + issue.kind + ' · ' + issue.message + ' · ' + issue.roadIds.join(' / '));
  lines.push('');
  lines.push('## 说明');
  lines.push('该报告只读生成，不修改原始地图。Corridor 自动分组只采纳高置信度连续关系；断口、折角、错位和不同层只记录为问题或候选，不自动修复。');
  return lines.join('\\n');
}

function renderSvg(report, base, model) {
  const b = base.bounds;
  const width = 1800, height = 1100;
  const pad = 30;
  const sx = (width - pad * 2) / Math.max(1, b.maxX - b.minX);
  const sy = (height - pad * 2) / Math.max(1, b.maxZ - b.minZ);
  const scale = Math.min(sx, sy);
  const tx = (x) => pad + (x - b.minX) * scale;
  const tz = (z) => pad + (z - b.minZ) * scale;
  const parts = [];
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">');
  parts.push('<rect width="100%" height="100%" fill="#0b1116"/>');
  const corridorIndex = new Map(model.corridors.map((c, i) => [c.id, i]));
  for (const road of base.roads) {
    const corridor = model.byRoadId.get(road.road.id);
    const index = corridor ? corridorIndex.get(corridor.id) ?? 0 : -1;
    const hue = index < 0 ? 210 : (index * 47) % 360;
    const color = corridor && corridor.segmentCount > 1 ? 'hsl(' + hue + ',72%,62%)' : '#64748b';
    const opacity = corridor && corridor.segmentCount > 1 ? 0.82 : 0.42;
    const d = road.points.map((p, i) => (i ? 'L' : 'M') + tx(p.x).toFixed(1) + ' ' + tz(p.z).toFixed(1)).join(' ');
    parts.push('<path d="' + d + '" fill="none" stroke="' + color + '" stroke-opacity="' + opacity + '" stroke-width="1.15" stroke-linecap="round"/>');
  }
  for (const seam of model.seams) {
    const color = seam.status === 'continuous' ? '#22c55e' : seam.status === 'kink' ? '#eab308' : seam.status === 'gap' ? '#f97316' : seam.status === 'grade-separated' ? '#a855f7' : '#ef4444';
    parts.push('<circle cx="' + tx(seam.point.x).toFixed(1) + '" cy="' + tz(seam.point.z).toFixed(1) + '" r="2.4" fill="' + color + '" stroke="#0b1116" stroke-width="0.7"/>');
  }
  for (const issue of model.issues.filter(i => i.severity !== 'info').slice(0, 600)) {
    parts.push('<circle cx="' + tx(issue.point.x).toFixed(1) + '" cy="' + tz(issue.point.z).toFixed(1) + '" r="3" fill="none" stroke="' + (issue.severity === 'error' ? '#ef4444' : '#f59e0b') + '" stroke-width="1.2"/>');
  }
  const s = report.stats;
  parts.push('<g font-family="Segoe UI, sans-serif" font-size="13" fill="#dbe7ef">');
  parts.push('<rect x="18" y="18" width="470" height="150" rx="8" fill="#0f1a22" stroke="#2d4554"/>');
  parts.push('<text x="34" y="44" font-size="16" fill="#f8fafc">清江市道路连续性分析</text>');
  parts.push('<text x="34" y="68">路段 ' + s.segments + ' · Corridor ' + s.corridors + ' · 多段 ' + s.multiSegmentCorridors + '</text>');
  parts.push('<text x="34" y="90">内部接缝 ' + s.internalSeams + ' · 折角 ' + s.kinks + ' · 断口 ' + s.gaps + ' · 错位 ' + s.offsets + '</text>');
  parts.push('<text x="34" y="112">不同层 ' + s.gradeSeparated + ' · 近邻候选 ' + s.nearMisses + ' · 同名不连续 ' + s.sameNameDisconnected + '</text>');
  parts.push('<text x="34" y="134">高/中/低置信度 ' + s.highConfidence + ' / ' + s.mediumConfidence + ' / ' + s.lowConfidence + '</text>');
  parts.push('<text x="34" y="156" fill="#8ba0b1">彩色=多段 Corridor；灰=单段；圆点=接缝/问题</text>');
  parts.push('</g>');
  parts.push('</svg>');
  return parts.join('\\n');
}
`;
writeFileSync(tempModule, (await build({
  stdin: { contents: entry, resolveDir: projectRoot, sourcefile: 'corridor-analysis.ts', loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent',
})).outputFiles[0].text);
try {
  await import(pathToFileURL(tempModule).href + '?t=' + Date.now());
} finally {
  if (existsSync(tempModule)) rmSync(tempModule, { force: true });
}
