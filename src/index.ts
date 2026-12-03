import { loadConfig } from "./config.js";
import { createServer } from "./server.js";

const cfg = loadConfig();
const app = createServer(cfg);
app.listen(cfg.PORT, () => {
  console.log(JSON.stringify({ level: "info", message: `Pennywise läuft auf Port ${cfg.PORT}`, provider: cfg.LLM_PROVIDER }));
});
