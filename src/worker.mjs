import { handle } from "./api.mjs";
import { storage } from "./ledger.mjs";
import timeline from "../data/monitor.json" with { type: "json" };
import data from "../data/replay.json" with { type: "json" };
import { files } from "helio:assets";
// This adapter is for an owner-only hosted sandbox. Real users use secure mode.
export default {
  fetch(request, env) {
    return handle(request, {
      files,
      requireSnapshotPair: true,
      store: storage(env.DB),
      data,
      timeline,
      sandbox: true,
      model: env.MODEL_URL
        ? {
            url: env.MODEL_URL,
            api: "compatible",
            model: env.MODEL_NAME,
            key: env.MODEL_KEY,
            timeoutMs: env.MODEL_TIMEOUT_MS,
          }
        : null,
    });
  },
};
