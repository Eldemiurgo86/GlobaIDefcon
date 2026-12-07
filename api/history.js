import { route, sendJson, getQuery } from "../lib/http.js";
import { getHistory } from "../lib/history.js";

export default route({
  GET: async (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(getQuery(req).get("limit")) || 168));
    sendJson(res, 200, { entries: await getHistory(limit) });
  },
});
