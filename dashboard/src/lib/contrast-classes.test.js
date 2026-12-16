import { describe, it, expect } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import colors from 'tailwindcss/colors';

// The dashboard is dark-only. The federation browser scan found grey text
// below the 4.5:1 that normal-size text needs on 19 of 20 routes (slate-500 to
// slate-700 measure 2.4:1 to 4.2:1 on its backgrounds); dim text uses
// slate-400 instead. This test keeps low-contrast text colours from coming
// back. It measures them instead of listing them, so a variant, an opacity
// (text-slate-400/40), another grey family or an arbitrary value
// (text-[#64748b]) cannot get past it. Borders and backgrounds are not text
// and are not checked.
const SRC = join(__dirname, '..');
const MIN_RATIO = 4.5;

// The lightest surface that carries text: cards and hovered rows are
// bg-slate-800, the rest is slate-900 and slate-950. A text colour that
// passes here passes on all of them.
const BACKGROUND = 'slate-800';

// Grey and neutral text is where dim text lives; coloured text (sky, red,
// amber) carries meaning and is chosen per use.
const GREYS = ['slate', 'gray', 'zinc', 'neutral', 'stone'];
const TEXT_COLOUR = new RegExp(
  String.raw`(?<![\w-])(?:[\w-]+:)*text-(?:(?<family>${GREYS.join('|')})-(?<shade>\d{2,3})|(?<plain>black|white)|\[(?<arbitrary>[^\]]+)\])(?:/(?<alpha>\d{1,3}|\[[\d.]+%?\]))?(?![\w-])`,
  'g',
);

// Tailwind 4 gives its palette in oklch; WCAG contrast needs relative
// luminance, which is a weighted sum of linear sRGB.
function oklchToLinearRgb(value) {
  const match = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+|none)\s*\)$/.exec(value);
  if (!match) throw new Error(`unexpected palette value: ${value}`);
  const l = Number(match[1]) / 100;
  const c = Number(match[2]);
  // Neutral greys have no hue ('none'); with no chroma it does not matter.
  const h = match[3] === 'none' ? 0 : (Number(match[3]) * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x) => Math.min(1, Math.max(0, x));
  return [
    clamp(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    clamp(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    clamp(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  ];
}

const toLinear = (channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
const fromLinear = (channel) => (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055);

function hexToLinearRgb(value) {
  let hex = value.replace('#', '');
  if (hex.length === 3) hex = [...hex].map((digit) => digit + digit).join('');
  if (!/^[\da-f]{6}$/i.test(hex)) return null;
  return [0, 2, 4].map((at) => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255));
}

function paletteColour(value) {
  return value.startsWith('oklch(') ? oklchToLinearRgb(value) : hexToLinearRgb(value);
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function ratio(foreground, background) {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// Text with opacity is drawn over its background; blending happens on the
// encoded sRGB values, as browsers do.
// Tailwind reads `/90` and `/[90%]` as percentages but `/[0.9]` as the
// fraction itself, so the two forms cannot share one divisor.
function opacity(alpha) {
  const bracketed = alpha.startsWith('[');
  const value = alpha.replace(/[[\]]/g, '');
  if (!bracketed || value.endsWith('%')) return Number.parseFloat(value) / 100;
  return Math.min(Number(value), 1);
}

function blend(foreground, background, alpha) {
  return foreground.map((channel, index) => toLinear(
    alpha * fromLinear(channel) + (1 - alpha) * fromLinear(background[index]),
  ));
}

const [bgFamily, bgShade] = BACKGROUND.split('-');
const backgroundColour = paletteColour(colors[bgFamily][bgShade]);

// The contrast of one matched class, or a reason it cannot be measured. A
// value that is not a colour (text-[11px] is a size) returns null.
function measure(match) {
  const { family, shade, plain, arbitrary, alpha } = match.groups;
  let colour;
  if (family) {
    const value = colors[family][shade];
    if (!value) return { reason: 'not a palette shade' };
    colour = paletteColour(value);
  } else if (plain) {
    colour = paletteColour(colors[plain]);
  } else if (/^#/.test(arbitrary)) {
    colour = hexToLinearRgb(arbitrary);
    if (!colour) return { reason: 'unreadable hex colour' };
  } else if (/^(?:color:|rgb|hsl|oklch|lab|lch|var\()/.test(arbitrary)) {
    // A colour this test cannot resolve is not allowed to pass unchecked.
    return { reason: 'arbitrary colour that cannot be measured; use a palette class' };
  } else {
    return null;
  }
  if (alpha) colour = blend(colour, backgroundColour, opacity(alpha));
  return { ratio: ratio(colour, backgroundColour) };
}

function offendersIn(text) {
  return [...text.matchAll(TEXT_COLOUR)].flatMap((match) => {
    const result = measure(match);
    if (!result) return [];
    if (result.reason) return [`${match[0]} (${result.reason})`];
    return result.ratio < MIN_RATIO ? [`${match[0]} (${result.ratio.toFixed(2)}:1)`] : [];
  });
}

// Text colours written as hex literals in code rather than as classes:
// Recharts draws axis ticks and labels as SVG text coloured by `fill`, inline
// style={{ color }} and named *_STYLE objects set CSS `color`, and stylesheets
// declare `color:`. A chart text style can also live in a variable
// (`const axis = { fill: ... }` passed as tick={axis}); such an object is read
// too, wherever it is declared in the same file. Swatch colours (legend dots,
// map paint, backgrounds) are not text and are left alone, so only these
// text-bearing spots are read. Canvas text (context.fillStyle before fillText)
// is not covered.
const HEX = String.raw`(?<hex>#[0-9a-fA-F]{3,8})`;
const LITERAL_TEXT_COLOUR = new RegExp(
  String.raw`(?:\b(?:tick|label|labelStyle|itemStyle|contentStyle)=\{\{[^}]*?\b(?:fill|color)|\bstyle=\{\{[^}]*?(?<![\w-])color|\b[A-Z][A-Z0-9_]*STYLE\s*=\s*\{[^}]*?(?<![\w-])color)\s*:\s*['"]${HEX}['"]`,
  'g',
);
const CSS_TEXT_COLOUR = new RegExp(String.raw`(?<![\w-])color\s*:\s*${HEX}(?![\w])`, 'g');
// A chart text prop given a variable, and that variable's object literal.
const CHART_TEXT_VARIABLE = /\b(?:tick|label|labelStyle|itemStyle|contentStyle)=\{\s*([A-Za-z_$][\w$]*)\s*\}/g;
const OBJECT_TEXT_COLOUR = new RegExp(String.raw`(?<![\w-])(?:fill|color)\s*:\s*['"]${HEX}['"]`, 'g');
// Escapes every regex metacharacter, backslash included, before the name is
// placed in a pattern.
const escapeName = (name) => name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

function heldTextColours(text) {
  const names = new Set([...text.matchAll(CHART_TEXT_VARIABLE)].map((match) => match[1]));
  return [...names].flatMap((name) => {
    const declaration = new RegExp(String.raw`\b(?:const|let|var)\s+${escapeName(name)}\s*=\s*\{([^}]*)\}`, 'g');
    return [...text.matchAll(declaration)].flatMap((object) =>
      [...object[1].matchAll(OBJECT_TEXT_COLOUR)].map((match) =>
        Object.assign(match, { 0: `${name} = { ${match[0]} }` })));
  });
}

function literalOffendersIn(text, { css = false } = {}) {
  const matches = css
    ? [...text.matchAll(CSS_TEXT_COLOUR)]
    : [...text.matchAll(LITERAL_TEXT_COLOUR), ...heldTextColours(text)];
  return matches.flatMap((match) => {
    const colour = hexToLinearRgb(match.groups.hex);
    if (!colour) return [`${match.groups.hex} (unreadable hex colour)`];
    const contrast = ratio(colour, backgroundColour);
    return contrast < MIN_RATIO ? [`${match[0].replace(/\s+/g, ' ')} (${contrast.toFixed(2)}:1)`] : [];
  });
}

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(?:[jt]sx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe('text colour contrast', () => {
  it(`keeps grey and arbitrary text colours at ${MIN_RATIO}:1 or more on ${BACKGROUND}`, () => {
    const offenders = sources(SRC).flatMap((path) => {
      const text = readFileSync(path, 'utf8');
      const found = [...offendersIn(text), ...literalOffendersIn(text, { css: path.endsWith('.css') })];
      return found.length ? [`${relative(SRC, path)}: ${[...new Set(found)].join(', ')}`] : [];
    });

    expect(offenders).toEqual([]);
  });

  it('matches the palette it measures', () => {
    // Known WCAG figures for Tailwind 4's palette on slate-800.
    const shade = (name) => measure([...name.matchAll(TEXT_COLOUR)][0]).ratio;
    expect(shade('text-slate-400')).toBeGreaterThan(MIN_RATIO);
    expect(shade('text-slate-500')).toBeLessThan(MIN_RATIO);
    expect(shade('text-white')).toBeGreaterThan(10);
  });

  it('catches each way the earlier guard could be bypassed', () => {
    const bypasses = [
      'text-slate-500',
      'hover:text-slate-600',
      'placeholder:text-slate-700',
      'text-slate-500/90', // opacity on a failing shade
      'text-slate-400/40', // opacity on a passing shade
      'text-slate-400/[0.3]', // arbitrary opacity as a fraction
      'text-slate-400/[30%]', // arbitrary opacity as a percentage
      'text-white/[0.4]', // a fraction that is too faint even on white
      'text-slate-800',
      'text-slate-900',
      'text-gray-500',
      'text-zinc-600',
      'text-neutral-700',
      'text-stone-500',
      'md:group-hover:text-gray-600',
      'text-black',
      'text-[#64748b]', // slate-500 as a hex value
      'text-[#333]',
      'text-[color:var(--dim)]', // cannot be measured, so not allowed
    ];
    for (const sample of bypasses) expect(offendersIn(sample), sample).toHaveLength(1);
  });

  it('leaves readable colours, sizes and other utilities alone', () => {
    const fine = 'text-slate-400 text-slate-300 text-slate-100 text-white text-gray-300 text-[#e2e8f0] text-slate-300/90 text-white/[0.9] text-white/[90%] text-[11px] text-xs text-sky-300 border-slate-600 bg-slate-500 text-left';
    expect(offendersIn(fine)).toEqual([]);
  });

  it('measures text colours given as hex literals in chart, style and stylesheet code', () => {
    const failing = [
      "<XAxis tick={{ fill: '#64748b', fontSize: 10 }} />", // Recharts tick in slate-500
      '<YAxis tick={{ fontSize: 10, fill: "#475569" }} />',
      "<Label label={{ fill: '#64748b' }} />",
      "<Legend itemStyle={{ color: '#64748b' }} />",
      "<span style={{ color: '#64748b' }}>x</span>",
      "<span style={{ fontSize: 11, color: '#333' }}>x</span>",
      "export const DIM_STYLE = { fontSize: 11, color: '#64748b' }",
      "<XAxis tick={{ fill: '#64748b80' }} />", // eight-digit hex cannot be measured
      "<Tooltip contentStyle={{ background: '#0f172a', color: '#64748b' }} />",
      // A tick style held in a variable, declared before or after its use.
      "const axis = { fill: '#64748b', fontSize: 11 }\n<XAxis tick={axis} />",
      "<YAxis tick={ dim } />\nlet dim = {\n  fontSize: 10,\n  fill: \"#475569\",\n}",
      "const $tip = { color: '#64748b' }\n<Tooltip itemStyle={$tip} />",
    ];
    for (const sample of failing) expect(literalOffendersIn(sample), sample).toHaveLength(1);
    expect(literalOffendersIn('.note { color: #64748b; }', { css: true })).toHaveLength(1);

    const fine = [
      "<XAxis tick={{ fill: '#94a3b8', fontSize: 10 }} />",
      "<span style={{ backgroundColor: '#64748b' }} />", // a swatch, not text
      "<span style={{ background: color }} />",
      "{ label: 'No drought', color: '#64748b' }", // legend data drawn as a dot
      "export const CHART_TOOLTIP_STYLE = { background: '#0f172a', color: '#cbd5e1' }",
      "const axis = { fill: '#94a3b8', fontSize: 11 }\n<XAxis tick={axis} />",
      "const swatch = { fill: '#64748b' }\n<Bar {...swatch} />", // not passed as chart text
      "const axis = { stroke: '#64748b' }\n<XAxis tick={axis} />", // a line colour, not text
    ];
    for (const sample of fine) expect(literalOffendersIn(sample), sample).toEqual([]);
    expect(literalOffendersIn('.x { background-color: #64748b; border-color: #333; }', { css: true })).toEqual([]);
  });

  it('scans TypeScript files as well as JavaScript and CSS', () => {
    const dir = mkdtempSync(join(tmpdir(), 'contrast-guard-'));
    try {
      for (const name of ['a.ts', 'b.tsx', 'c.js', 'd.jsx', 'e.css', 'f.test.tsx', 'g.md']) writeFileSync(join(dir, name), '');
      expect(sources(dir).map((path) => relative(dir, path)).sort()).toEqual(['a.ts', 'b.tsx', 'c.js', 'd.jsx', 'e.css']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
