import { route, sendJson } from "../lib/http.js";
import { requireAdmin } from "../lib/auth.js";

// Lets the admin panel check a token before unlocking its controls.
export default route({
  POST: (req, res) => {
    requireAdmin(req);
    sendJson(res, 200, { ok: true });
  },
});
