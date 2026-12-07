import { route, sendJson } from "../lib/http.js";
import { getSensors } from "../lib/sensors.js";

export default route({
  GET: async (req, res) => sendJson(res, 200, await getSensors()),
});
