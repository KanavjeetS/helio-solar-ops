// Grouping of overlapping drops into reviews: connected components (cluster)
// and the minimum shared-hour cover inside each component (sharedHours).
import test from "node:test";
import assert from "node:assert/strict";
import {
  cluster,
  sharedHours,
  graph,
  snapshot,
  select,
} from "../../src/ontology.mjs";
import { replay, episode, users } from "./fixtures.mjs";

const sig = (site, asset, start, end) => ({
  site,
  asset,
  start,
  end,
  key: `signal/${asset}/${start}`,
});

test("cluster joins drops that share a full hour, transitively", () => {
  const a = sig("A", "A-01", 0, 8),
    b = sig("A", "A-02", 4, 12),
    c = sig("A", "A-03", 8, 16);
  // a and c share no slot, but both share an hour with b.
  const groups = cluster([a, b, c]);
  assert.equal(groups.length, 1);
  assert.deepEqual(new Set(groups[0]), new Set([a, b, c]));
});

test("cluster needs four overlapping slots: three are not a shared hour", () => {
  const groups = cluster([sig("A", "A-01", 0, 7), sig("A", "A-02", 4, 12)]);
  assert.equal(groups.length, 2);
  const joined = cluster([sig("A", "A-01", 0, 8), sig("A", "A-02", 4, 12)]);
  assert.equal(joined.length, 1);
});

test("cluster never crosses a plant boundary, even for identical windows", () => {
  const groups = cluster([sig("A", "A-01", 10, 20), sig("B", "B-01", 10, 20)]);
  assert.equal(groups.length, 2);
  for (const g of groups) assert.equal(new Set(g.map((s) => s.site)).size, 1);
});

test("cluster of nothing is nothing", () => {
  assert.deepEqual(cluster([]), []);
});

test("sharedHours splits a chain into groups that each share a real hour", () => {
  const chain = [
    sig("A", "A-01", 0, 8),
    sig("A", "A-02", 4, 12),
    sig("A", "A-03", 8, 16),
  ];
  const groups = sharedHours(chain);
  assert.deepEqual(
    groups.map((g) => g.map((s) => s.asset)),
    [["A-01", "A-02"], ["A-03"]],
  );
  for (const g of groups) {
    const commonStart = Math.max(...g.map((s) => s.start)),
      commonEnd = Math.min(...g.map((s) => s.end));
    assert.ok(commonEnd - commonStart >= 4, "every group must share one hour");
  }
});

// Brute-force minimum number of hour starts that hit every window [start, end-4].
function minimumCover(signals) {
  const points = [...new Set(signals.flatMap((s) => [s.start, s.end - 4]))];
  for (let size = 1; size <= signals.length; size++) {
    const choose = (from, left, picked) => {
      if (left === 0)
        return signals.every((s) =>
          picked.some((p) => s.start <= p && p <= s.end - 4),
        );
      for (let i = from; i < points.length; i++)
        if (choose(i + 1, left - 1, [...picked, points[i]])) return true;
      return false;
    };
    if (choose(0, size, [])) return size;
  }
  return signals.length;
}

test("sharedHours is a minimum, complete and disjoint cover (randomized)", () => {
  let seed = 7;
  const rand = (n) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed % n;
  };
  for (let round = 0; round < 300; round++) {
    const signals = Array.from({ length: 1 + rand(6) }, (_, i) => {
      const start = 20 + rand(30);
      return sig("A", `A-${i}`, start, start + 4 + rand(10));
    });
    const groups = sharedHours(signals);
    const flat = groups.flat();
    assert.equal(flat.length, signals.length, "each signal exactly once");
    assert.equal(new Set(flat).size, signals.length);
    for (const g of groups)
      assert.ok(
        Math.min(...g.map((s) => s.end)) - Math.max(...g.map((s) => s.start)) >=
          4,
      );
    assert.equal(groups.length, minimumCover(signals), JSON.stringify(signals));
  }
});

test("graph turns a chain into separate shared-hour reviews with stable keys", () => {
  const day = "2020-06-07";
  const data = replay({
    [day]: {
      A: {
        "A-01": { 70: [episode(40, 48)] },
        "A-02": { 70: [episode(44, 52)] },
        "A-03": { 70: [episode(48, 56)] },
      },
    },
  });
  const { reviews } = snapshot(data, users.op, day, []);
  assert.deepEqual(reviews.map((r) => r.key).sort(), [
    `review/A/${day}/70/40/shared/44`,
    `review/A/${day}/70/40/shared/48`,
  ]);
  for (const r of reviews) {
    assert.equal(r.grouping, "shared-hour");
    assert.ok(r.common.end - r.common.start >= 4);
    assert.equal(r.status, "new");
  }
});

test("a single-group component keeps the parent key; plants stay separate", () => {
  const day = "2020-06-07";
  const data = replay({
    [day]: {
      A: { "A-01": { 70: [episode(40, 48)] } },
      B: {
        "B-05": { 70: [episode(40, 48)] },
        "B-06": { 70: [episode(41, 49)] },
      },
    },
  });
  const { reviews } = snapshot(data, users.op, day, []);
  const keys = reviews.map((r) => r.key).sort();
  assert.deepEqual(keys, [`review/A/${day}/70/40`, `review/B/${day}/70/40`]);
  const b = reviews.find((r) => r.key.startsWith("review/B"));
  assert.deepEqual(b.assets, ["B-05", "B-06"]);
  assert.equal(b.kwh, 200);
});

test("graph links every signal to exactly one review", () => {
  const day = "2020-06-07";
  const data = replay({
    [day]: {
      A: {
        "A-01": { 70: [episode(30, 36), episode(60, 70)] },
        "A-02": { 70: [episode(32, 40)] },
      },
    },
  });
  const g = graph(data, users.op, day);
  const signals = select(g.objects, "Signal").map((o) => o.primaryKey);
  const grouped = g.links.filter((l) => l.type === "groups").map((l) => l.to);
  assert.deepEqual([...grouped].sort(), [...signals].sort());
});
