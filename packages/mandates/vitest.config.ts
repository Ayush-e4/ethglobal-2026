import { defineConfig } from "vitest/config";

// Under `pnpm test` every package's tests run at once; the default 5 s can run out under load.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
