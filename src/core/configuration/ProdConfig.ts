import { DefaultServerConfig } from "./DefaultConfig";
import { GameEnv } from "./Config";

export const prodConfig = new (class extends DefaultServerConfig {
  numWorkers(): number {
    const envWorkers = process.env.NUM_WORKERS;
    if (envWorkers) {
      const parsed = parseInt(envWorkers, 10);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    return 20;
  }
  env(): GameEnv {
    return GameEnv.Prod;
  }
  jwtAudience(): string {
    return "frontwars.io";
  }
})();
