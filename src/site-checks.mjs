// @ts-check
// Plant-level indicators are separate from peer flags, diagnoses and work orders.
// Input power is kW. Sun is the plane-of-array proxy in kW/m².
// Learn one positive median slope from an explicitly earlier window.
export function calibrate(frames, devices) {
  const ratios = frames
    .filter(([kw, sun, n]) => n === devices && sun >= 0.35 && kw > 0)
    .map(([kw, sun, n]) => kw / (sun * n))
    .sort((a, b) => a - b);
  return ratios.length < 20
    ? null
    : Math.round(ratios[Math.floor(ratios.length / 2)] * 100) / 100;
}
export function siteCheck(values, devices, slope, prior) {
  const [kw, sun, n, , , zeros] = values;
  const coverage = n >= Math.ceil(0.9 * devices),
    enough = coverage && sun >= 0.3 && Number.isInteger(zeros);
  const expected = enough && slope > 0 ? slope * sun * n : null;
  const ratio = expected ? kw / expected : null;
  let state = !coverage
    ? "incomplete"
    : !Number.isInteger(zeros) || sun == null
      ? "unknown"
      : sun < 0.3
        ? "low-sun"
        : zeros === devices
          ? "all-zero"
          : zeros >= Math.ceil(devices / 2)
            ? "many-zero"
            : ratio !== null && ratio < 0.4
              ? "low-conversion"
              : expected
                ? "within-screen"
                : "uncalibrated";
  const baseState = state;
  const length = prior?.baseState === state ? prior.length + 1 : 1;
  // Immediately surface a complete measured zero. Other shared losses require two observations.
  const below = ratio !== null && ratio < 0.6 ? (prior?.below ?? 0) + 1 : 0;
  const urgent =
    state === "all-zero" ||
    (["many-zero", "low-conversion"].includes(state) && length >= 2);
  const advisory = !urgent && below >= 4;
  if (advisory) state = "conversion-watch";
  return {
    state,
    baseState,
    below,
    advisory,
    urgent,
    zeros: zeros ?? null,
    ratio: ratio === null ? null : Math.round(ratio * 1000) / 1000,
    length,
    attention: urgent || advisory,
  };
}

// One-sided logger check. Only flag the fourth and subsequent identical,
// positive samples of a contiguous series. No backwards filling of earlier points.
export function persistence(last, at, kw, cadence = 900000) {
  const length = !(kw > 0)
    ? 0
    : last?.kw === kw && at - last.at === cadence
      ? last.length + 1
      : 1;
  return { kw, at, length, possibleFreeze: length >= 4 };
}
export function interpretation(f, devices) {
  const c = f.plant;
  if (c.state === "all-zero")
    return `All ${devices} inverters reported zero in daylight. Check the grid and meter logs. Cause unconfirmed.`;
  if (c.state === "many-zero")
    return `${c.zeros} units reported zero in daylight. ${c.attention ? "Review shared conditions." : "Await another reading."}`;
  if (c.state === "conversion-watch")
    return "Output remained below 60% of the irradiance estimate for an hour. Verify the sensor and site log.";
  if (c.state === "low-conversion")
    return `Output was ${Math.round(c.ratio * 100)}% of the irradiance estimate. ${c.attention ? "Check curtailment and sensor alignment." : "Await another reading."}`;
  if (c.state === "incomplete")
    return "Plant screening is inconclusive due to incomplete coverage.";
  if (f.possibleFreeze)
    return "Unchanged positive readings. Check for a stuck meter or output limiting.";
  if (c.state === "unknown")
    return "Plant screening lacks sensor or device data.";
  return "";
}
