import { defineConfig } from "vitest/config";

// The browser agent's tests drive a real Chromium; when every package's tests run at once
// (CI, `pnpm test`), the default 5 s can run out before the browser is up.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
