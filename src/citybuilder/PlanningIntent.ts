import type { InterchangePlan, RampReference } from './InterchangeTypes';
import type {
  CityDesignPrinciples, CityObject, CityProject, DelegatedDesignRegion, DelegatedRegionCategory,
  Junction, PlanningIntentMode, PlanningIntentSpec, RoadCrossing, RoadPath,
} from './types';

export const PLANNING_INTENT_LABELS: Record<PlanningIntentMode, string> = {
  fixed: '已确定规划',
  reference: '参考性规划',
  agent_design: 'Agent 自主设计',
};

export const PLANNING_INTENT_DESCRIPTIONS: Record<PlanningIntentMode, string> = {
  fixed: '用户明确决定的内容：Agent 必须遵守，不得擅自更改名称、走向、等级、连接与关键交通组织。',
  reference: '明确设计方向与主要依据：Agent 应尽可能保留原始意图，仅在工程合理化时适度优化实现。',
  agent_design: '用户明确授权 Agent 在边界、约束与全城规划上下文内自主完成具体工程设计与细节构建。',
};

export const DELEGATED_CATEGORY_LABELS: Record<DelegatedRegionCategory, string> = {
  'mountain-terrain': '山体与自然地形',
  'building-cluster': '建筑群功能区',
  interchange: '复杂立交自主区',
  'river-landscape': '滨水与水系景观',
  'special-engineering': '特殊工程区段',
  'urban-district': '城市片区综合设计',
  custom: '自定义自主设计区',
};

export function defaultDesignPrinciples(): CityDesignPrinciples {
  return {
    overallLayoutStyle: '尊重规划路网骨架与城市地形格局，形成主次分明、连续贯通的现代城市道路网络。',
    centralDistrictOrganization: '中心区优先保持规则街区尺度与连续慢行界面，普通路口与信号组织严格遵循 Builder 规划。',
    expresswaySystemPrinciple: '快速路主线坚持连续无障碍通行与全封闭断面（无慢行道/人行道），仅在规范转换节点与互通立交实现等级衔接。',
    mainServiceRoadPrinciple: '主辅路各自保持清晰路权与出入口组织，辅路承担沿线集散及慢行功能，不与主线混行。',
    natureCityRelationship: '城市道路、桥梁、隧道与山体、河湖顺滑衔接，避免割裂生态廊道或突兀填挖。',
    districtCharacteristics: '依据道路沿线环境风格、地标及建筑功能分区体现片区风貌差异。',
    realismRequirements: '路面标线、净空、纵坡过渡、信号灯相位与指路标志体系真实合规。',
    customPrinciples: [],
  };
}

export function effectiveDesignPrinciples(project: CityProject): CityDesignPrinciples {
  const base = defaultDesignPrinciples();
  const saved = project.designPrinciples;
  if (!saved) return base;
  return {
    overallLayoutStyle: saved.overallLayoutStyle || base.overallLayoutStyle,
    centralDistrictOrganization: saved.centralDistrictOrganization || base.centralDistrictOrganization,
    expresswaySystemPrinciple: saved.expresswaySystemPrinciple || base.expresswaySystemPrinciple,
    mainServiceRoadPrinciple: saved.mainServiceRoadPrinciple || base.mainServiceRoadPrinciple,
    natureCityRelationship: saved.natureCityRelationship || base.natureCityRelationship,
    districtCharacteristics: saved.districtCharacteristics || base.districtCharacteristics,
    realismRequirements: saved.realismRequirements || base.realismRequirements,
    customPrinciples: [...(saved.customPrinciples ?? [])],
    updatedAt: saved.updatedAt,
  };
}

export function roadPlanningIntent(road: RoadPath): PlanningIntentSpec {
  if (road.locked) {
    return {
      mode: 'fixed',
      attributes: {
        alignment: 'fixed',
        elevation: 'fixed',
        name: 'fixed',
        presetId: 'fixed',
        speedLimit: 'fixed',
        lanes: 'fixed',
        crossSection: 'fixed',
        surfaceEngineering: road.planningIntent?.attributes?.surfaceEngineering ?? 'agent_design',
      },
      note: road.planningIntent?.note ?? road.intent,
      source: 'user',
    };
  }
  if (road.planningIntent) {
    const mode = road.planningIntent.mode;
    return {
      mode,
      attributes: {
        alignment: mode,
        elevation: mode,
        name: 'fixed',
        presetId: 'fixed',
        speedLimit: 'fixed',
        lanes: mode === 'agent_design' ? 'reference' : 'fixed',
        crossSection: mode === 'agent_design' ? 'reference' : 'fixed',
        surfaceEngineering: 'agent_design',
        ...(road.planningIntent.attributes ?? {}),
      },
      note: road.planningIntent.note ?? road.intent,
      requirements: road.planningIntent.requirements,
      source: road.planningIntent.source ?? 'user',
    };
  }
  return {
    mode: 'fixed',
    attributes: {
      alignment: 'fixed',
      elevation: 'fixed',
      name: 'fixed',
      presetId: 'fixed',
      speedLimit: 'fixed',
      lanes: 'fixed',
      crossSection: 'fixed',
      surfaceEngineering: 'agent_design',
    },
    note: road.intent,
    source: 'default',
  };
}

export function cityObjectPlanningIntent(object: CityObject): PlanningIntentSpec {
  if (object.locked) {
    return {
      mode: 'fixed',
      attributes: {
        boundary: 'fixed',
        name: 'fixed',
        type: 'fixed',
        volumeDetail: 'reference',
      },
      note: object.note,
      requirements: object.requirements,
      source: 'user',
    };
  }
  if (object.planningIntent) {
    const mode = object.planningIntent.mode;
    return {
      mode,
      attributes: {
        boundary: mode === 'fixed' ? 'fixed' : 'reference',
        elevationDetail: mode === 'fixed' ? 'reference' : 'agent_design',
        massingAndMaterials: mode === 'agent_design' ? 'agent_design' : 'reference',
        ...(object.planningIntent.attributes ?? {}),
      },
      note: object.planningIntent.note ?? object.note,
      requirements: object.planningIntent.requirements ?? object.requirements,
      source: object.planningIntent.source ?? 'user',
    };
  }
  // Sensible conservative default without granting unconstrained agent_design on legacy items:
  if (object.type === 'terrain' || object.type === 'building' || object.type === 'public') {
    return {
      mode: 'reference',
      attributes: { boundary: 'fixed', elevationDetail: 'agent_design', massingAndMaterials: 'agent_design' },
      note: object.note,
      requirements: object.requirements,
      source: 'default',
    };
  }
  return {
    mode: 'reference',
    attributes: { alignment: 'reference', boundary: 'fixed', hydraulicAndDetail: 'agent_design' },
    note: object.note,
    requirements: object.requirements,
    source: 'default',
  };
}

export function crossingPlanningIntent(crossing: RoadCrossing): PlanningIntentSpec {
  if (crossing.planningIntent) return crossing.planningIntent;
  if (crossing.relation === 'agent') {
    return {
      mode: 'agent_design',
      attributes: { participatingRoads: 'fixed', verticalStructure: 'agent_design', rampGeometry: 'agent_design' },
      source: 'default',
    };
  }
  if (crossing.decision === 'pending') {
    return {
      mode: 'reference',
      attributes: { crossingPoint: 'fixed', decisionStatus: 'reference' },
      source: 'default',
    };
  }
  return {
    mode: 'fixed',
    attributes: { verticalRelation: 'fixed', clearance: 'fixed', structuralGeometry: 'agent_design' },
    source: 'default',
  };
}

export function junctionPlanningIntent(junction: Junction): PlanningIntentSpec {
  if (junction.planningIntent) return junction.planningIntent;
  if (junction.agentTask) {
    return {
      mode: 'agent_design',
      attributes: { participatingRoads: 'fixed', approachesAndConnections: 'reference', pavementAndGeometry: 'agent_design' },
      note: junction.note,
      source: 'user',
    };
  }
  return {
    mode: junction.source === 'manual' || junction.locked ? 'fixed' : 'reference',
    attributes: {
      participatingRoads: 'fixed',
      signalized: 'fixed',
      lanePlan: junction.lanePlanSource === 'manual' ? 'fixed' : 'reference',
      pavementDetail: 'agent_design',
    },
    note: junction.note,
    source: junction.source === 'manual' || junction.locked ? 'user' : 'default',
  };
}

export function interchangePlanningIntent(plan: InterchangePlan): PlanningIntentSpec {
  if (plan.planningIntent) return plan.planningIntent;
  const hasExplicitRefs = plan.references.length > 0;
  const mode: PlanningIntentMode = plan.completion === 'preset' && !hasExplicitRefs ? 'agent_design' : 'reference';
  return {
    mode,
    attributes: {
      participatingRoads: 'fixed',
      ports: 'fixed',
      disabledMovements: 'fixed',
      requiredMovements: 'fixed',
      referenceLines: 'reference',
      rampGeometryAndBridges: 'agent_design',
    },
    note: plan.note,
    source: 'default',
  };
}

export function referencePlanningIntent(ref: RampReference): PlanningIntentSpec {
  return ref.planningIntent ?? {
    mode: 'reference',
    attributes: { sourcePort: 'fixed', targetPort: 'fixed', trajectoryShape: 'reference' },
    note: ref.note ?? ref.association?.engineeringNote,
    source: 'default',
  };
}

export function migratePlanningIntents(project: CityProject): string[] {
  if (project.planningIntentVersion === 1) return project.intentMigrationNotes ?? [];
  const notes: string[] = [];
  for (const road of project.roads) {
    if (!road.planningIntent) {
      road.planningIntent = { ...roadPlanningIntent(road), source: 'legacy-migrated' };
    }
  }
  for (const object of project.cityObjects) {
    if (!object.planningIntent) {
      const migrated = cityObjectPlanningIntent(object);
      // Do not escalate ambiguous legacy objects into unrestricted agent_design automatically.
      if (migrated.mode === 'agent_design' && object.status !== 'draft') migrated.mode = 'reference';
      object.planningIntent = { ...migrated, source: 'legacy-migrated' };
    }
  }
  for (const plan of project.interchangePlans ?? []) {
    if (!plan.planningIntent) {
      plan.planningIntent = { ...interchangePlanningIntent(plan), source: 'legacy-migrated' };
    }
  }
  notes.push('旧版城市规划已保守迁移至三态规划意图体系：已绘制道路默认标记为 fixed（路面工程交由 Agent 实施），自然地形/建筑区域与参考线标记为 reference（未在无明确授权下擅自赋予自主设计权限）。');
  project.planningIntentVersion = 1;
  project.intentMigrationNotes = notes;
  return notes;
}

export function delegatedRegionSummaryList(project: CityProject): DelegatedDesignRegion[] {
  return project.delegatedRegions ?? [];
}

export function designPrinciplesMarkdown(project: CityProject): string {
  const dp = effectiveDesignPrinciples(project);
  const custom = dp.customPrinciples.filter(line => line.trim());
  return `# ${project.name} — 全局城市设计原则

> 本文件仅表达整座城市的总体设计原则；具体道路或立交的局部要求见 \`planning/annotations.json\` 与 \`planning/intent-rules.json\`，不将个别道路临时备注错误提升为全城原则。

## 1. 总体布局风格
${dp.overallLayoutStyle}

## 2. 城市中心区道路组织
${dp.centralDistrictOrganization}

## 3. 快速路与高速公路体系组织
${dp.expresswaySystemPrinciple}

## 4. 主辅路设计原则
${dp.mainServiceRoadPrinciple}

## 5. 自然地理与城市建设关系
${dp.natureCityRelationship}

## 6. 区域建设特色
${dp.districtCharacteristics}

## 7. 城市真实感与工程精细度要求
${dp.realismRequirements}
${custom.length ? `\n## 8. 用户补充全城原则\n${custom.map(c => `- ${c}`).join('\n')}\n` : ''}`;
}
