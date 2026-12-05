import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The app's "@/…" imports, for tests too; 30 s timeouts for when every package tests at once.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
