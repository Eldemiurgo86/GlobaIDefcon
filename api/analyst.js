import { route, sendJson, readJson } from "../lib/http.js";
import { requireAdmin } from "../lib/auth.js";
import { runAnalyst } from "../lib/analyst.js";
import { getIntel } from "../lib/intel.js";

export default route({
  POST: async (req, res) => {
    requireAdmin(req);
    const { mode, query } = await readJson(req);
    // A cold serverless instance has no report in memory yet.
    await getIntel();
    sendJson(res, 200, await runAnalyst(mode, query));
  },
});
