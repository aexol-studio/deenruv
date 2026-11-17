import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Run from the repository root:
// pnpm exec vitest run --config packages/react-ui-devkit/src/components/molecules/ListTable.vitest.config.mts
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("../../", import.meta.url)) },
  },
  test: {
    include: [fileURLToPath(new URL("./ListTable.spec.tsx", import.meta.url))],
    environment: "node",
  },
});
