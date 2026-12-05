# Current vehicle audio mapping

Registered: 28; {"ICE":17,"EV":5,"Hybrid":6,"mapped":22,"fallback":6,"unsupported":0}.

| Vehicle | Type | ICE | Electric units | Status | Reason |
|---|---|---|---|---|---|
| family-sedan | ICE | na-i4 |  | mapped |  |
| sport-coupe | ICE | i6 |  | mapped |  |
| test-6at-sedan | ICE | na-i4 |  | mapped |  |
| test-7dct-sedan | ICE | turbo-i4 |  | mapped |  |
| cvt-family-sedan | ICE | na-i4 |  | mapped |  |
| executive-lwb-2t | ICE | turbo-i4 |  | mapped |  |
| road-suv-v6-8at | ICE | v6 |  | mapped |  |
| ferrari-458-italia | ICE | flat-v8 |  | mapped |  |
| tesla-model-3-rwd | EV | — | rear: PMSM_EFFECTIVE_ORDER_3 | mapped |  |
| bmw-530li-g38 | ICE | turbo-i4 |  | mapped |  |
| porsche-taycan-4s | EV | — | front: PMSM_EFFECTIVE_ORDER_4; rear: PMSM_EFFECTIVE_ORDER_4 | mapped |  |
| volkswagen-golf-gti | ICE | turbo-i4 |  | mapped |  |
| mercedes-e300l-v214 | Hybrid | turbo-i4 | isg: procedural fallback | fallback | isg: No declared motor acoustic type/effective order |
| mercedes-maybach-s680-z223 | ICE | v12 |  | mapped |  |
| xiaomi-su7-max-2026 | EV | — | front: INDUCTION_EFFECTIVE_ORDER_2; rear: PMSM_EFFECTIVE_ORDER_4 | mapped |  |
| koenigsegg-jesko-attack | ICE | flat-v8 |  | mapped |  |
| tank-500-hi4-t | Hybrid | turbo-i4 | p2: procedural fallback | fallback | p2: No V1.1 bank for declared PMSM_EFFECTIVE_ORDER_6 |
| byd-qin-plus-dmi-210-2026 | Hybrid | na-i4 | front: PMSM_EFFECTIVE_ORDER_4; generator: procedural fallback | fallback | generator: No V1.1 bank for declared PMSM_EFFECTIVE_ORDER_6 |
| volkswagen-magotan-b9-2024 | ICE | turbo-i4 |  | mapped |  |
| nissan-sylphy-2026 | ICE | na-i4 |  | mapped |  |
| mazda-mx5-club-softtop-2026 | ICE | na-i4 |  | mapped |  |
| tesla-model-y-long-range-awd-2027 | EV | — | front: INDUCTION_EFFECTIVE_ORDER_2; rear: PMSM_EFFECTIVE_ORDER_3 | mapped |  |
| li-i9-home-2026 | EV | — | front: INDUCTION_EFFECTIVE_ORDER_2; rear: PMSM_EFFECTIVE_ORDER_3 | mapped |  |
| hongqi-h9-qixiang-2025 | Hybrid | turbo-i4 | isg: procedural fallback | fallback | isg: No declared motor acoustic type/effective order |
| bmw-m4-competition-xdrive-2026 | ICE | i6 |  | mapped |  |
| cadillac-xt5-platinum-2027 | Hybrid | turbo-i4 | isg: procedural fallback | fallback | isg: No declared motor acoustic type/effective order |
| denza-z9gt-dm-2026 | Hybrid | turbo-i4 | front: PMSM_EFFECTIVE_ORDER_4; generator: procedural fallback; rear: procedural fallback | fallback | generator: No V1.1 bank for declared PMSM_EFFECTIVE_ORDER_6; rear: No declared motor acoustic type/effective order |
| audi-rs7-performance-2025 | ICE | cross-v8 |  | mapped |  |

Actual means declared in source, not independently measured hardware. effectiveOrder is an acoustic order, not a verified pole-pair count.
Family acoustics and gear-ratio interpolation are Estimated. Absent motor type/order is never invented.
Player: full layers. Nearby AI: two actors, dominant rotating unit body stem plus simplified ICE. Far AI: one shared bed.
