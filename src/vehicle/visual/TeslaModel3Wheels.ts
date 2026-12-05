import * as THREE from 'three';

import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';
import type { VehicleVisualConfig } from './VehicleVisualConfig';

/**
 * Tesla aero wheel with rounded tyre shoulders, barrel, aero cover and brake disc.
 * Geometry is shared across the four corners with the cover fitted outboard.
 */
export function buildTeslaAeroWheels(
  root: THREE.Group,
  config: VehicleVisualConfig,
): { pivots: Record<VehicleWheelId, THREE.Group>; wheels: THREE.Mesh[] } {
  const radius = config.wheelRadius;
  const width = config.dimensions.wheelWidth;
  const halfWidth = width * .5;
  const crossflow = config.body.exterior === 'tesla-model-y';
  const name = crossflow ? 'Model Y Crossflow' : 'Model 3';
  const rimRadius = (crossflow ? 19 : 18) * .0254 / 2;

  const rubber = new THREE.MeshStandardMaterial({ color: 0x101214, roughness: .90, metalness: .01 });
  const darkAlloy = new THREE.MeshStandardMaterial({
    color: 0x252a2f, roughness: .38, metalness: .72, side: THREE.DoubleSide,
  });
  const aeroFace = new THREE.MeshStandardMaterial({
    color: crossflow ? 0x42484d : 0x596066, roughness: .28, metalness: .78,
  });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6b7177, roughness: .44, metalness: .70 });
  const caliper = new THREE.MeshStandardMaterial({ color: 0x2c3136, roughness: .52, metalness: .38 });
  const hubCap = new THREE.MeshStandardMaterial({ color: 0x14181c, roughness: .30, metalness: .62 });
  const satin = new THREE.MeshStandardMaterial({ color: 0x9aa2a8, roughness: .24, metalness: .86 });

  const tyreTemplate: readonly (readonly [number, number])[] = [
    [rimRadius * .96, -halfWidth],
    [radius * .80, -halfWidth * .99],
    [radius * .935, -halfWidth * .91],
    [radius * .988, -halfWidth * .73],
    [radius, -halfWidth * .46],
    [radius, halfWidth * .46],
    [radius * .988, halfWidth * .73],
    [radius * .935, halfWidth * .91],
    [radius * .80, halfWidth * .99],
    [rimRadius * .96, halfWidth],
  ];
  const tyreGeometry = new THREE.LatheGeometry(
    tyreTemplate.map(([r, y]) => new THREE.Vector2(r, y)), 36);
  tyreGeometry.rotateZ(Math.PI / 2);
  const barrelGeometry = new THREE.CylinderGeometry(rimRadius * .99, rimRadius * .99, width * .88, 28, 1, true);
  barrelGeometry.rotateZ(Math.PI / 2);
  const discGeometry = new THREE.CylinderGeometry(radius * .48, radius * .48, .018, 24);
  discGeometry.rotateZ(Math.PI / 2);
  const coverGeometry = new THREE.CylinderGeometry(rimRadius * .975, rimRadius * .975, .014, 28);
  coverGeometry.rotateZ(Math.PI / 2);
  const innerDiscGeometry = new THREE.CylinderGeometry(rimRadius * .90, rimRadius * .90, .010, 22);
  innerDiscGeometry.rotateZ(Math.PI / 2);
  const hubGeometry = new THREE.CylinderGeometry(radius * .142, radius * .142, .016, 18);
  hubGeometry.rotateZ(Math.PI / 2);
  const hubRingGeometry = new THREE.TorusGeometry(radius * .115, .004, 6, 20);
  hubRingGeometry.rotateY(Math.PI / 2);
  const caliperGeometry = new THREE.BoxGeometry(.05, .105, .062);

  // The cooling openings share one mesh across all slots.
  const slotPositions: number[] = [];
  const slotIndices: number[] = [];
  const slotCount = crossflow ? 7 : 6;
  const innerRadius = crossflow ? rimRadius * .49 : radius * .40;
  const outerRadius = crossflow ? rimRadius * .91 : radius * .66;
  for (let slot = 0; slot < slotCount; slot += 1) {
    const base = slot * 4;
    const a0 = slot / slotCount * Math.PI * 2 + .05;
    const a1 = a0 + (crossflow ? .34 : .13);
    const sweep = crossflow ? .19 : 0;
    for (const angle of [a0, a1]) {
      slotPositions.push(0, innerRadius * Math.cos(angle), innerRadius * Math.sin(angle));
      slotPositions.push(0, outerRadius * Math.cos(angle + sweep), outerRadius * Math.sin(angle + sweep));
    }
    // a0-inner, a0-outer, a1-inner, a1-outer
    slotIndices.push(base, base + 1, base + 3, base, base + 3, base + 2);
  }
  const slotGeometry = new THREE.BufferGeometry();
  slotGeometry.setAttribute('position', new THREE.Float32BufferAttribute(slotPositions, 3));
  slotGeometry.setIndex(slotIndices);
  slotGeometry.computeVertexNormals();

  const wheelPositions = localWheelPositions(config.dimensions);
  const pivots = {} as Record<VehicleWheelId, THREE.Group>;
  const wheels: THREE.Mesh[] = [];
  for (const id of VEHICLE_WHEEL_IDS) {
    const position = wheelPositions[id];
    const outboard = id.endsWith('Left') ? -1 : 1;
    const pivot = new THREE.Group();
    pivot.name = `${id} Tesla wheel mount`;
    pivot.userData.wheelId = id;
    pivot.position.set(position.x, position.y - (config.staticBodyOffsetY ?? 0), position.z);
    pivots[id] = pivot;

    const tyre = new THREE.Mesh(tyreGeometry, rubber);
    tyre.name = 'Tyre';
    tyre.castShadow = true;
    tyre.receiveShadow = true;
    const tyreWidth = id.startsWith('front') ? config.dimensions.frontWheelWidth : config.dimensions.rearWheelWidth;
    tyre.scale.x = (tyreWidth ?? width) / width;

    const barrel = new THREE.Mesh(barrelGeometry, darkAlloy);
    barrel.name = name + ' open aero wheel barrel';
    const disc = new THREE.Mesh(discGeometry, steel);
    disc.name = name + ' brake disc';
    disc.position.x = outboard * .028;
    const cover = new THREE.Mesh(coverGeometry, aeroFace);
    cover.name = name + ' aero wheel cover';
    cover.position.x = outboard * (halfWidth - .018);
    const slots = new THREE.Mesh(slotGeometry, darkAlloy);
    slots.name = name + ' aero cover slots';
    slots.position.x = outboard * (halfWidth - .011);
    if (outboard < 0) slots.scale.x = -1;
    const hub = new THREE.Mesh(hubGeometry, hubCap);
    hub.name = name + ' wheel hub cap';
    hub.position.x = outboard * (halfWidth - .010);
    const hubRing = new THREE.Mesh(hubRingGeometry, satin);
    hubRing.name = name + ' hub cap ring';
    hubRing.position.x = outboard * (halfWidth - .0075);
    const innerDisc = new THREE.Mesh(innerDiscGeometry, darkAlloy);
    innerDisc.name = name + ' inboard wheel face';
    innerDisc.position.x = -outboard * (halfWidth - .018);
    const brakeCaliper = new THREE.Mesh(caliperGeometry, caliper);
    brakeCaliper.name = name + ' brake caliper';
    brakeCaliper.position.set(-outboard * .065, .095, .075);
    brakeCaliper.rotation.x = .45;

    tyre.add(barrel, disc, cover, slots, hub, hubRing, innerDisc, brakeCaliper);
    pivot.add(tyre);
    root.add(pivot);
    wheels.push(tyre);
  }
  return { pivots, wheels };
}
