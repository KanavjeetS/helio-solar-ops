// @ts-check
// An independent daylight performance check. No work, peer or ledger state.
// A profile estimates per-device kW / (kW/m²) at discrete irradiance levels.
export const policy = "daylight-shadow-v1";
const centers = Array.from({ length: 9 }, (_, i) => 400 + i * 100);
/** @type {(values: any[], devices: number) => boolean} */
const clean = ([power, sun, n, , low, zeros], devices) =>
  Number.isFinite(power) &&
  power > 0 &&
  sun >= 0.35 &&
  sun <= 1.25 &&
  n === devices &&
  zeros === 0 &&
  Array.isArray(low) &&
  low.length === 0;
const rounded = (x, n = 4) => Number(x.toFixed(n));
const middle = (xs) => {
  xs.sort((a, b) => a - b);
  return (xs[(xs.length - 1) >> 1] + xs[xs.length >> 1]) / 2;
};

// Seven explicitly dated days, using only complete, producing plant samples.
// A cell needs support on three different days. Never extrapolate into
// unsupported irradiance ranges. A failed calibration is itself a result.
export function fitCurve(days, devices) {
  if (days.length !== 7 || days.some((rows) => rows.length !== 96))
    throw Error("Provide seven complete daily grids");
  const samples = days.flatMap((rows, i) =>
    rows
      .filter((v) => clean(v, devices))
      .map(([kw, sun]) => ({
        day: i,
        light: Math.round(sun * 1000),
        slope: kw / (sun * devices),
      })),
  );
  if (samples.length < 40 || new Set(samples.map((r) => r.day)).size < 4)
    return null;
  const factors = centers.map((center) => {
    const peers = samples.filter((r) => Math.abs(r.light - center) <= 150);
    if (peers.length < 12 || new Set(peers.map((r) => r.day)).size < 3)
      return null;
    return rounded(middle(peers.map((r) => r.slope)));
  });
  return factors.some((x) => x !== null && x > 0)
    ? { policy, devices, fitSamples: samples.length, factors }
    : null;
}
const profiles = new WeakMap();
export function recordedCurve(archive, site, devices, day) {
  const days = Object.keys(archive.days).sort();
  if (!days[7] || day < days[7]) return null;
  const cache = profiles.get(archive) ?? new Map();
  if (!cache.has(site)) {
    const curve = fitCurve(
      days.slice(0, 7).map((d) => archive.days[d][site]),
      devices,
    );
    cache.set(site, curve && { ...curve, site, through: days[6] });
    profiles.set(archive, cache);
  }
  return cache.get(site);
}

// Explicit opt-in for a signed collector. A human-commissioned slope belongs
// to this plant alone. It is not borrowed from the unlabelled historical data.
export function commissionedCurve(site, devices, slope) {
  if (!Number.isFinite(slope) || slope <= 0 || slope > 10000)
    throw Error("Missing site conversion reference");
  return {
    policy,
    site,
    devices,
    commissioned: true,
    factors: centers.map(() => slope),
  };
}

function score4(window, fraction) {
  const ratios = window.map((x) => (fraction * x.kw) / x.expected);
  const kw = (window.reduce((s, r) => s + r.kw, 0) * fraction) / 4;
  const expected = window.reduce((s, r) => s + r.expected, 0) / 4;
  const ratio = kw / expected;
  // Reject spikes, interrupted drops and major failures covered separately.
  const watch =
    ratio <= 0.86 &&
    ratio >= 0.6 &&
    ratios.filter((x) => x <= 0.9).length >= 3 &&
    ratios.every((x) => x <= 1 && x >= 0.5);
  return {
    ratio: rounded(ratio),
    observedKwh: rounded(kw, 2),
    expectedKwh: rounded(expected, 2),
    watch,
  };
}

// Caller creates one instance per plant/run. No future readings are used.
// Reset at a gap or at midnight in the installation's civil time.
/**
 * @param {any} profile fitted or commissioned curve, or null
 * @param {number} devices
 * @param {number} [offsetMinutes]
 * @returns {(at: number, values: any[]) => any}
 */
export function screening(profile, devices, offsetMinutes = 330) {
  const history = [];
  let previous;
  const localDay = (at) => Math.floor((at + offsetMinutes * 60000) / 86400000);
  return (at, values) => {
    const reset = (reason) => {
      history.length = 0;
      return { status: reason, watch: false };
    };
    if (!profile || profile.policy !== policy || profile.devices !== devices)
      return reset("uncalibrated");
    if (
      previous == null ||
      at - previous !== 900000 ||
      localDay(at) !== localDay(previous)
    )
      history.length = 0;
    previous = at;
    const [power, sun, count, , low, zeros] = values;
    if (
      count !== devices ||
      sun == null ||
      !Number.isInteger(zeros) ||
      !Number.isFinite(power)
    )
      return reset("incomplete");
    if (sun < 0.35 || sun > 1.25) return reset("outside-light-range");
    if (!clean(values, devices) || low.length) return reset("check-devices");
    const index = Math.min(8, Math.floor((Math.round(sun * 1000) - 350) / 100));
    const slope = profile.factors[index];
    if (!(slope > 0)) return reset("unsupported-light-band");
    history.push({ at, kw: power, expected: slope * devices * sun });
    if (history.length > 4) history.shift();
    if (history.length < 4)
      return { status: "collecting", samples: history.length, watch: false };
    return {
      status: "assessed",
      start: history[0].at,
      through: at,
      ...score4(history, 1),
      simulation: { lossPercent: 20, ...score4(history, 0.8) },
    };
  };
}

export function describeScreen(s) {
  if (!s?.watch) return "";
  return `Read-only check: the last four readings produced ${s.observedKwh} kWh against a local sunlight reference of ${s.expectedKwh} kWh (${Math.round(s.ratio * 100)}%). Verify meter calibration and operating limits before attributing a cause.`;
}
