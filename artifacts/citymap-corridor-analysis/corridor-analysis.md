# 清江市道路连续性只读分析

- 地图：清江市 · City Main v507
- 道路 Segment：3292
- 路口：306；显式 roadLinks：2937
- 自动组织 Corridor：394（多段 corridor 330，最长 150 段）
- 内部接缝：2900；连续 2848，折角 31，断口 0，错位 21，不同层 0
- 置信度：高 359 / 中 18 / 低 17
- 近邻未连接候选：632；同名但不连续：264

## 最长逻辑道路
- 东临高速 · 150 段 · 52704 m · continuous · 置信度 1.00
- 东临高速 · 144 段 · 52040 m · continuous · 置信度 1.00
- 晨江高速 · 130 段 · 74122 m · continuous · 置信度 1.00
- 晨江高速 · 128 段 · 74123 m · continuous · 置信度 1.00
- 东北绕城高速 · 86 段 · 50395 m · continuous · 置信度 1.00
- 北岭高速 · 74 段 · 20519 m · continuous · 置信度 0.45
- 西南绕城高速 · 74 段 · 21733 m · continuous · 置信度 1.00
- 北岭高速 · 73 段 · 20412 m · continuous · 置信度 0.45
- 沿江高速 · 63 段 · 31810 m · continuous · 置信度 1.00
- 沿江高速 · 61 段 · 31821 m · continuous · 置信度 1.00
- 西南绕城高速 · 58 段 · 27607 m · continuous · 置信度 1.00
- 东北绕城高速 · 58 段 · 40524 m · continuous · 置信度 1.00
- 城际连接高速 · 56 段 · 33278 m · continuous · 置信度 1.00
- 解放大街 · 53 段 · 10327 m · kink · 置信度 0.60
- 城际连接高速 · 52 段 · 33849 m · continuous · 置信度 1.00

## 待处理示例
- error · offset · 接缝方向/错位 47° · intercity-eb-split-split / regional:G4516:out
- error · offset · 接缝方向/错位 59° · regional:v8:airport-city-road / regional:v8:airport-city-out
- error · offset · 接缝方向/错位 56° · urban-institutional / urban-roundabout-West
- warning · kink · 内部接缝折角 18° · urban-roundabout-West-split / urban-diagonal-split-split-split-split-c91-section
- warning · kink · 内部接缝折角 40° · urban-diagonal-split-split-split-split-2-split-c91 / urban-diagonal-split-split-split-split-3-split
- error · offset · 接缝方向/错位 89° · urban-underpass-end-approach / urban-underpass-west-link
- error · offset · 接缝方向/错位 54° · urban-underpass-west-link / v4-west-m91
- error · offset · 接缝方向/错位 56° · v4-access-1-c91 / urban-east-arterial-split
- warning · kink · 内部接缝折角 30° · v4-south-split-3-c91 / v4-south-c91-section
- error · offset · 接缝方向/错位 85° · v4-south-c91 / v4-south-logistics-west
- error · offset · 接缝方向/错位 49° · v4-south-logistics-west / v4-industrial
- warning · kink · 内部接缝折角 21° · v4-industrial-split-split-c91 / v5-south-logistics-split-split-c91
- warning · kink · 内部接缝折角 38° · v5-south-logistics-split-split-c91 / v5-south-logistics-split-c91
- warning · kink · 内部接缝折角 44° · v5-south-logistics-split-c91 / v5-south-logistics-c91
- warning · kink · 内部接缝折角 23° · v4-south-logistics-east / v4-south-split-split
- warning · kink · 内部接缝折角 24° · v4-south-split-2-split-split-c91 / v4-south-split-2-split-split-2-split-split-v91-section
- warning · kink · 内部接缝折角 22° · v4-south-split-2-split-split-2-split-split-v91 / v4-south-split-2-split-split-2-split-v91
- warning · kink · 内部接缝折角 31° · v8-beijing-road-split-2-v91-c91 / v8-beijing-road-c91-section
- warning · kink · 内部接缝折角 25° · v4-west-split-3-split-m91 / v4-west-split-3-split-split-m91
- warning · kink · 内部接缝折角 23° · v4-west-split-split-2-m91-section / v4-west-split-split-m91
- error · offset · 接缝方向/错位 58° · v4-access-4-split-c91 / v4-access-5
- warning · kink · 内部接缝折角 26° · v5-north-campus-c91 / v5-north-campus-split
- error · offset · 接缝方向/错位 66° · v4-central-split-split-split-m91 / v61-exhibition-road
- warning · kink · 内部接缝折角 19° · v9-newcity-seven / v9-newcity-seven-split-2-c91
- warning · kink · 内部接缝折角 35° · v9-newcity-seven-split-c91 / v9-newcity-seven-split-split
- warning · kink · 内部接缝折角 31° · diamond-east:west-local-split-v91-section / v4-access-16-m91
- warning · kink · 内部接缝折角 18° · v8-campus-avenue-split-split-v91 / v8-campus-south-split-v91-section
- warning · kink · 内部接缝折角 28° · v8-campus-north-split-v91 / v91-ns-0-a-0
- error · offset · 接缝方向/错位 180° · v91-ew-0-a-0 / v91-ew-0-b-0
- error · offset · 接缝方向/错位 180° · v91-ns-1-a-3-section / v91-ns-1-b-3-section

## 说明
该报告只读生成，不修改原始地图。Corridor 自动分组只采纳高置信度连续关系；断口、折角、错位和不同层只记录为问题或候选，不自动修复。