import data from "../data/replay.json" with { type: "json" };
import { snapshot, principal, round } from "../src/ontology.mjs";
const user = principal("report", "supervisor");
const days = Object.keys(data.days).sort();
const outputs = [50, 70, 85].map((threshold) => {
  const views = days.map((day) => snapshot(data, user, day, [], threshold));
  const sum = (fn) => round(views.reduce((a, v) => a + fn(v), 0));
  return {
    threshold,
    days: views.length,
    signals: sum((v) => v.signals.length),
    groups: sum((v) => v.reviews.length),
    groupsWithoutCommonHour: sum(
      (v) =>
        v.reviews.filter((r) => !r.common || r.common.end - r.common.start < 4)
          .length,
    ),
    sharedReviews: sum((v) => v.reviews.filter((r) => r.shared).length),
    missingReadings: sum((v) => v.summary.missing),
    expectedReadings: sum((v) => v.summary.possible),
    estimatedPeerGapKwh: sum((v) => v.summary.gap),
    energyFromObservedSamplesKwh: sum((v) => v.summary.energy),
  };
});
console.log(
  JSON.stringify(
    {
      source: data.source,
      policy: data.policy,
      from: days[0],
      through: days.at(-1),
      outputs,
    },
    null,
    2,
  ),
);
