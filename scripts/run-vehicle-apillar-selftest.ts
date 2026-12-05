import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { bmwM4InnerPillar } from '../src/vehicle/visual/BMWM42026Canopy';
import { rs7InnerPillar } from '../src/vehicle/visual/AudiRS72025Canopy';

// Both actual production builders borrow these rails for the glass, exterior skin and inner cover.
for (const [name, sample] of [['M4', bmwM4InnerPillar], ['RS7', rs7InnerPillar]] as const) {
  let maximumDeviation = 0;
  for (const side of [-1, 1]) for (const v of [0, .5, 1]) {
    const start = new Vector3(...sample(0, v, side)), end = new Vector3(...sample(.8, v, side));
    for (let i = 0; i <= 80; i++) {
      const p = new Vector3(...sample(i / 100, v, side));
      const reference = start.clone().lerp(end, i / 80);
      maximumDeviation = Math.max(maximumDeviation, p.distanceTo(reference));
    }
    for (const join of [.8, 1]) {
      const p = new Vector3(...sample(join, v, side));
      const before = p.clone().sub(new Vector3(...sample(join - .00001, v, side))).normalize();
      const after = new Vector3(...sample(join + .00001, v, side)).sub(p).normalize();
      assert(before.dot(after) > .9999, `${name}: tangent continuity at ${join}`);
    }
    const left = sample(.4, v, -1), right = sample(.4, v, 1);
    assert(Math.abs(left[0] + right[0]) < 1e-9 && Math.abs(left[1] - right[1]) < 1e-9 && Math.abs(left[2] - right[2]) < 1e-9);
  }
  assert(maximumDeviation < 1e-8, `${name}: structural pillar bends by ${maximumDeviation} m`);
  console.log(JSON.stringify({ vehicle: name, straightSectionMaximumDeviationM: maximumDeviation, smoothHeader: true, bothSides: true }));
}
