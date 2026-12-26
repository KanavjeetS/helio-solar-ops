// @ts-check
// Static public demo only. A new instance per page, no server or shared ledger.
import { handle } from "./api.mjs";
export function session({ data, timeline }) {
  const records = [];
  const store = {
    async rows(site) {
      return records.filter((x) => x.site === site).map((x) => ({ ...x }));
    },
    async insert(row) {
      if (
        records.some(
          (r) =>
            r.site === row.site && (r.seq === row.seq || r.token === row.token),
        )
      )
        throw Error("Replay conflict");
      records.push({ ...row });
    },
  };
  const env = {
    data,
    timeline,
    sandbox: true,
    requireSnapshotPair: true,
    files: new Map(),
    store,
  };
  return (path, options) => {
    const url = new URL(path, "https://helio.invalid");
    if (
      url.origin !== "https://helio.invalid" ||
      ![
        "/api/graph",
        "/api/view",
        "/api/ask",
        "/api/monitor",
        "/api/ledger",
        "/api/decide",
      ].includes(url.pathname)
    ) {
      throw Error("Unavailable in the public replay.");
    }
    return handle(new Request(url, options), env);
  };
}
