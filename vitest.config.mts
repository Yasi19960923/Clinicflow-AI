import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const serverOnlyStub = fileURLToPath(new URL("./tests/support/server-only.ts", import.meta.url));

export default defineConfig({
  resolve: { tsconfigPaths: true, alias: { "server-only": serverOnlyStub } },
  test: {
    projects: [
      { extends: true, test: { name: "unit", include: ["tests/unit/**/*.test.ts", "tests/security/**/*.test.ts"], environment: "node" } },
      {
        extends: true,
        test: {
          name: "integration", include: ["tests/integration/**/*.test.ts"], environment: "node",
          globalSetup: ["tests/support/db-global-setup.ts"], fileParallelism: false, testTimeout: 60_000, hookTimeout: 120_000,
          env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/clinicflow_test", APP_MODE: "demo", NODE_ENV: "test", INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), INTERNAL_API_SECRET: "test-internal-secret-123456", WHATSAPP_APP_SECRET: "test-app-secret", WHATSAPP_VERIFY_TOKEN: "test-verify-token" },
        },
      },
    ],
  },
});
