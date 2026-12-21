// Calendar and clock resolution for questions. All labels are IST (UTC+05:30,
// no daylight saving), and anything naming another zone fails closed.
import test from "node:test";
import assert from "node:assert/strict";
import { period, canonical } from "../../src/time.mjs";

const days = {};
for (
  let d = Date.parse("2020-05-15T00:00Z");
  d <= Date.parse("2020-06-17T00:00Z");
  d += 86400000
)
  days[new Date(d).toISOString().slice(0, 10)] = {};
const data = { days };
const ask = (q, selected = "2020-06-07") =>
  period(data, selected, canonical(q));

test("12-hour clocks map midnight and noon correctly", () => {
  assert.equal(ask("plant b at 12am").clock, "00:00");
  assert.equal(ask("plant b at 12:15am").clock, "00:15");
  assert.equal(ask("plant b at 12pm").clock, "12:00");
  assert.equal(ask("plant b at 1pm").clock, "13:00");
  assert.equal(ask("plant b at noon").clock, "12:00");
  assert.equal(ask("plant b at midnight").clock, "00:00");
  assert.equal(ask("plant b at 23:45").clock, "23:45");
  assert.equal(ask("plant b at 9 in the morning").clock, "09:00");
  assert.equal(ask("plant b at 3:30 in the afternoon").clock, "15:30");
});

test("impossible or off-grid clocks fail closed instead of rounding", () => {
  for (const q of [
    "plant b at 0am",
    "plant b at 13pm",
    "plant b at 10:07",
    "plant b at 24:00",
    "plant b at 10:10pm",
  ])
    assert.ok(ask(q).error, q);
});

test("other time zones and relative days are refused, not converted", () => {
  for (const q of [
    "plant b at 10:00 utc",
    "plant b at 10:00 gmt",
    "plant b at 9am pst",
    "plant b at 9am eastern",
    "plant b at 9am cet",
    "plant b at 9am yesterday",
    "plant b tomorrow at 9am",
  ])
    assert.ok(ask(q).error, q);
});

test("named and ISO dates resolve; dates outside the replay do not", () => {
  assert.equal(ask("plant b on 2 june at 10:00").day, "2020-06-02");
  assert.equal(ask("plant b on june 2nd at 10:00").day, "2020-06-02");
  assert.equal(ask("plant b on 2020-05-15 at 10:00").day, "2020-05-15");
  assert.ok(ask("plant b on 2020-05-14 at 10:00").error);
  assert.ok(ask("plant b on june 31 at 10:00").error);
  assert.ok(ask("plant b on 2 june 2021 at 10:00").error);
  assert.ok(
    ask("plant b on 2 june and 3 june").error,
    "two dates are ambiguous",
  );
});

test("last week is the previous Monday-to-Sunday; last 7 days ends on the selected day", () => {
  // 2020-06-07 is a Sunday.
  const week = ask("energy for plant b last week");
  assert.deepEqual(
    [week.days[0], week.days.at(-1)],
    ["2020-05-25", "2020-05-31"],
  );
  const seven = ask("energy for plant b over the last 7 days");
  assert.deepEqual(
    [seven.days[0], seven.days.at(-1)],
    ["2020-06-01", "2020-06-07"],
  );
  // A window reaching before the first replay day fails closed.
  assert.ok(ask("energy for plant b last week", "2020-05-18").error);
});

test("live questions cannot carry a historical date or clock", () => {
  assert.equal(ask("current plant b readings").current, true);
  assert.ok(ask("current plant b readings at 10:00").error);
  assert.ok(ask("live plant b readings on 2 june").error);
});
