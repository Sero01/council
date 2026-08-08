import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";
import { TEST_SA_JSON } from "./test/fixtures/service-account";

export default defineWorkersConfig({
  test: {
    include: ["test/**/*.test.ts"],
    poolOptions: {
      workers: {
        // SQLite-backed DOs trip the isolated-storage teardown; tests use a
        // unique board id each, so per-test isolation isn't needed.
        isolatedStorage: false,
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          // Test-only FCM service account so the push path can run end to end.
          bindings: { FCM_SERVICE_ACCOUNT: TEST_SA_JSON },
        },
      },
    },
  },
});
