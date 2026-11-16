import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    server: {
      deps: {
        // Use the emitted CommonJS package natively so ORM entity constructors
        // retain the same identity across imports and internal require() calls.
        external: [/\/dist\/plugin-server\//],
      },
    },
  },
});
