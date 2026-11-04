import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";

const require = createRequire(import.meta.url);

export default defineConfig({
  resolve: {
    alias: {
      // Reuse the UI devkit's existing React test dependency without installing packages.
      "react-test-renderer": require.resolve("react-test-renderer", {
        paths: [
          new URL("../../packages/react-ui-devkit", import.meta.url).pathname,
        ],
      }),
    },
  },
});
