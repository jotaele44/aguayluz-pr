// The sky over a place, for the Coastal tab. Solar altitude is the NOAA solar calculator
// with refraction; colours are the Same Sky board's, blended in OKLab so dusk never greys out.

const RAD = Math.PI / 180
const DEG = 180 / Math.PI
const sin = (d) => Math.sin(d * RAD)
const cos = (d) => Math.cos(d * RAD)
const tan = (d) => Math.tan(d * RAD)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const norm = (v) => ((v % 360) + 360) % 360

const refraction = (a) => {
  if (a > 85) return 0
  const te = tan(a)
  const s = a > 5 ? 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5
    : a > -0.575 ? 1735 + a * (-518.2 + a * (103.4 + a * (-12.79 + a * 0.711)))
      : -20.772 / te
  return s / 3600
}

/** { alt, rising }: solar altitude in degrees, and whether it is before solar noon. */
export function sunAt(ms, lat, lon) {
  const jd = ms / 864e5 + 2440587.5
  const t = (jd - 2451545) / 36525
  const meanLon = norm(280.46646 + t * (36000.76983 + t * 0.0003032))
  const anom = 357.52911 + t * (35999.05029 - 0.0001537 * t)
  const ecc = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
  const center = sin(anom) * (1.914602 - t * (0.004817 + 0.000014 * t)) + sin(2 * anom) * (0.019993 - 0.000101 * t) + sin(3 * anom) * 0.000289
  const node = 125.04 - 1934.136 * t
  const lonApp = meanLon + center - 0.00569 - 0.00478 * sin(node)
  const obliq = 23.4392911 - 0.0130042 * t - 1.64e-7 * t * t + 5.04e-7 * t ** 3 + 0.00256 * cos(node)
  const decl = Math.asin(sin(obliq) * sin(lonApp)) * DEG
  const y = tan(obliq / 2) ** 2
  const eqTime = 4 * DEG * (y * sin(2 * meanLon) - 2 * ecc * sin(anom) + 4 * ecc * y * sin(anom) * cos(2 * meanLon) - 0.5 * y * y * sin(4 * meanLon) - 1.25 * ecc * ecc * sin(2 * anom))
  const dayPart = jd + 0.5 - Math.floor(jd + 0.5)
  const solar = (((dayPart * 1440 + eqTime + 4 * lon) % 1440) + 1440) % 1440
  const hourAngle = solar / 4 - 180
  const geo = 90 - Math.acos(clamp(sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(hourAngle), -1, 1)) * DEG
  return { alt: geo + refraction(geo), rising: hourAngle < 0 }
}

const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const gam = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055)
const lab = (h) => {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16)))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
const unlab = ([L, A, B]) => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return `#${rgb.map((v) => clamp(Math.round(gam(v)), 0, 255).toString(16).padStart(2, '0')).join('')}`
}

// [high, middle, horizon]
const PHASE = Object.fromEntries(Object.entries({
  night: ['#0e1540', '#161e4d', '#252c60'],
  dusk: ['#2b2c63', '#43366c', '#5b3f74'],
  dawn: ['#a889b5', '#cc9f90', '#f0b56a'],
  golden: ['#a05a6b', '#d98a5e', '#f0b56a'],
  day: ['#74a8e8', '#95c0ee', '#b5d4f4'],
}).map(([name, colours]) => [name, colours.map(lab)]))
const stops = (edge) => [[-24, 'night'], [-12, 'dusk'], [-3, edge], [0, edge], [10, 'day']]

/** [high, middle, horizon] colours for a sun position. */
export function skyColours({ alt, rising }) {
  const S = stops(rising ? 'dawn' : 'golden')
  const i = S.findIndex(([at]) => alt < at)
  if (i === 0) return PHASE.night.map(unlab)
  if (i === -1) return PHASE.day.map(unlab)
  const [a0, from] = S[i - 1]
  const [a1, to] = S[i]
  const k = (alt - a0) / (a1 - a0)
  return PHASE[from].map((c, j) => unlab(c.map((v, n) => v + (PHASE[to][j][n] - v) * k)))
}

/** A left-to-right gradient of the sky from t0 to t1. */
export function skyGradient(t0, t1, lat, lon) {
  const steps = Math.min(200, Math.max(24, Math.round((t1 - t0) / 2_700_000)))
  const at = Array.from({ length: steps + 1 }, (_, i) => skyColours(sunAt(t0 + ((t1 - t0) * i) / steps, lat, lon))[1])
  return `linear-gradient(90deg, ${at.join(', ')})`
}
