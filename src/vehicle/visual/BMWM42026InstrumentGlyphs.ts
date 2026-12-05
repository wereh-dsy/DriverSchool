// Original squared display glyphs in a 120 × 100 grid. Counters use even-odd fill.
const outlines: Readonly<Record<string, string>> = {
  '0': 'M17 0H103Q118 0 118 15V85Q118 100 103 100H17Q2 100 2 85V15Q2 0 17 0Z M27 19Q23 19 23 23V77Q23 81 27 81H93Q97 81 97 77V23Q97 19 93 19Z',
  '1': 'M31 20L55 0H74V100H53V24L31 40Z',
  '2': 'M5 16Q5 0 22 0H102Q118 0 118 16V39Q118 52 103 56L27 74Q25 75 25 79V81H118V100H3V76Q3 62 18 58L92 40Q97 39 97 34V23Q97 19 93 19H30Q26 19 26 23V30H5Z',
  '3': 'M6 0H102Q118 0 118 16V35Q118 45 109 49Q118 53 118 64V84Q118 100 102 100H6V81H92Q97 81 97 76V64Q97 59 92 59H34V40H92Q97 40 97 35V23Q97 19 92 19H6Z',
  '4': 'M8 0H29V55H82V0H103V55H120V74H103V100H82V74H8Z',
  '5': 'M6 0H115V19H27V39H102Q118 39 118 55V84Q118 100 102 100H6V81H93Q97 81 97 77V62Q97 58 93 58H6Z',
  '6': 'M18 0H112V19H28Q23 19 23 24V40H102Q118 40 118 56V84Q118 100 102 100H18Q2 100 2 84V16Q2 0 18 0Z M23 59V77Q23 81 28 81H93Q97 81 97 77V63Q97 59 92 59Z',
  '7': 'M3 0H118V16L59 100H34L92 19H3Z',
  '8': 'M18 0H102Q118 0 118 16V35Q118 44 110 49Q118 54 118 65V84Q118 100 102 100H18Q2 100 2 84V65Q2 54 10 49Q2 44 2 35V16Q2 0 18 0Z M28 19Q23 19 23 24V33Q23 39 28 39H92Q97 39 97 33V24Q97 19 92 19Z M28 58Q23 58 23 63V76Q23 81 28 81H92Q97 81 97 76V63Q97 58 92 58Z',
  '9': 'M18 0H102Q118 0 118 16V84Q118 100 102 100H8V81H92Q97 81 97 76V60H18Q2 60 2 44V16Q2 0 18 0Z M28 19Q23 19 23 23V37Q23 41 28 41H97V23Q97 19 92 19Z',
  P: 'M4 0H102Q118 0 118 16V47Q118 63 102 63H25V100H4Z M25 19V44H92Q97 44 97 39V24Q97 19 92 19Z',
  R: 'M4 0H101Q117 0 117 16V42Q117 58 100 58H87L120 100H94L62 59H25V100H4Z M25 19V40H91Q96 40 96 36V23Q96 19 91 19Z',
  N: 'M4 0H24L96 72V0H117V100H97L25 28V100H4Z',
};

// Paths are cached independently of telemetry and rasterize at the cluster canvas resolution.
const glyphs = typeof Path2D === 'undefined' ? null
  : new Map(Object.entries(outlines).map(([key, outline]) => [key, new Path2D(outline)]));

export function drawBMWM4Glyphs(c: CanvasRenderingContext2D, value: string, x: number, y: number,
  height: number, color: string, align: 'center' | 'left' | 'right' = 'center'): void {
  c.fillStyle = color;
  if (!glyphs || !Array.from(value).every(glyph => glyphs.has(glyph))) {
    c.font = `650 ${height * 1.34}px Bahnschrift, sans-serif`;
    c.textBaseline = 'middle';
    c.textAlign = align;
    c.fillText(value, x, y);
    return;
  }
  const scale = height / 100;
  const advance = 138;
  const width = value.length * advance - (advance - 120);
  const origin = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
  c.save();
  c.translate(x + origin * scale, y - height / 2);
  c.scale(scale, scale);
  for (const glyph of value) {
    c.fill(glyphs.get(glyph)!, 'evenodd');
    c.translate(advance, 0);
  }
  c.restore();
}
