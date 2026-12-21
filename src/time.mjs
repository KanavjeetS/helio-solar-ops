// @ts-check
// Resolve calendar and clock before choosing any domain tool. All dates are IST
// calendar labels. UTC arithmetic below only advances date labels without DST.
export function canonical(input) {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(
      /\b(?:plants?|sites?)\s+([a-z])\s+(and|or|vs|versus)\s+([a-z])\b/g,
      "plant $1 $2 plant $3",
    )
    .replace(
      /\b(\d{1,2})(?::([0-5][0-9]))?\s+(in the morning|in the afternoon|in the evening)\b/g,
      (_, h, m, part) =>
        h + ":" + (m ?? "00") + (part === "in the morning" ? "am" : "pm"),
    );
}
const months = { may: 5, jun: 6, june: 6 };
const named =
  /\b(?:(may|jun(?:e)?)\s+(\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th)?\s+(may|jun(?:e)?))\b(?:,?\s+(\d{4})\b)?/gi;
const iso = /\b\d{4}-\d{2}-\d{2}\b/g;
const tick =
  /\b(noon|midnight)|\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b/gi;
const plus = (day, n) =>
  new Date(Date.parse(day + "T00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
const pad = (n) => String(n).padStart(2, "0");
const invalid = {
  error:
    "Specify one available date (15 May–17 June 2020) and at most one 15-minute time in IST. For energy totals, use one day, last week or the last seven days.",
};
export function period(data, selected, q) {
  const dates = [],
    clocks = [];
  const range = /\b(last week|(?:last|past|previous) (?:seven|7) days)\b/g;
  const spans = [...q.matchAll(range)];
  const text = q
    .replace(iso, (date) => {
      dates.push(date);
      return " ";
    })
    .replace(named, (_, m, n, d, month, y) => {
      dates.push(`${y ?? 2020}-${pad(months[m || month])}-${pad(d || n)}`);
      return " ";
    })
    .replace(tick, (_, special, hh, mm, ampm, h, m) => {
      let hour = Number(hh ?? h);
      const minute = Number(mm ?? m ?? 0);
      if (special) hour = special === "noon" ? 12 : 0;
      if (ampm)
        hour =
          hour < 1 || hour > 12 ? 99 : (hour % 12) + (ampm === "pm" ? 12 : 0);
      clocks.push(
        hour <= 23 && minute <= 59 && minute % 15 === 0
          ? pad(hour) + ":" + pad(minute)
          : null,
      );
      return " ";
    })
    .replace(range, " ");
  const workflow =
    /\b(inspection|work order|review|ticket|case|approval|workflow|decision|pending)\b/.test(
      text,
    );
  const current =
    /\b(live|incoming|fresh|stale|right now|currently)\b/.test(text) ||
    (!workflow && /\b(current|latest|now)\b/.test(text));
  const day = dates[0] ?? selected;
  const rest = text
    .replace(/\b[a-z][- ]\d{1,3}\b/g, " ")
    .replace(/\b(?:50|70|85)%|\b[1-6] (?:crew|team|slot)s?\b/g, " ");
  if (
    !Object.hasOwn(data.days, day) ||
    dates.length > 1 ||
    spans.length > 1 ||
    clocks.length > 1 ||
    clocks.includes(null) ||
    (current && (clocks.length || dates.length || spans.length)) ||
    (spans.length && clocks.length) ||
    /\d|[:/](?!m²)|\b(mon(day)?|tue(sday)?|wed(nesday)?|thu(rsday)?|fri(day)?|sat(urday)?|sun(day)|yesterday|tomorrow|today|tonight|morning|afternoon|evening|tonight|ytd|quarter|month|monthly|week|weekly|year|january|february|march|april|may|june?|july|august|september|october|november|december|utc|gmt|pst|est|cst|edt|pdt|pacific|eastern|central|london|new york|cet|bst|ce[s]?t|aest|jst|hkt|sgt|mst|mdt|zulu|am|pm|o'clock)\b/.test(
      rest,
    ) ||
    (/\b(?:last|next|previous|past|this) (?:hours?|days?|night|weekend|fortnight|weeks?)|\b(?:between|before|after|since|until|around)\b/.test(
      text,
    ) &&
      !!(clocks.length || dates.length || spans.length))
  )
    return invalid;
  const week = spans[0]?.[0] === "last week";
  const offset = week
    ? -7 - ((new Date(day + "T00:00Z").getUTCDay() + 6) % 7)
    : -6;
  const days = spans.length
    ? Array.from({ length: 7 }, (_, i) => plus(day, offset + i))
    : [day];
  if (days.some((d) => !Object.hasOwn(data.days, d))) return invalid;
  return {
    text: text.trim(),
    day: days.at(-1),
    days,
    clock: clocks[0],
    current,
    week,
    explicit: dates.length > 0,
  };
}
