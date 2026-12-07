import { route, sendJson } from "../lib/http.js";
import { requireAdmin } from "../lib/auth.js";
import { getIntel, publicReport } from "../lib/intel.js";

async function respond(res, force) {
  const { report, stale, error } = await getIntel({ force });
  sendJson(res, 200, { report: publicReport(report), stale, error: error ?? null });
}

export default route({
  // Public: serves the cached report and refreshes it at most once per INTEL_TTL_MINUTES.
  GET: (req, res) => respond(res, false),
  // Admin: forces a new report now.
  POST: (req, res) => {
    requireAdmin(req);
    return respond(res, true);
  },
});
