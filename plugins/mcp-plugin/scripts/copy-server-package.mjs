import { copyFileSync } from "node:fs";
copyFileSync(
  new URL("../src/plugin-server/package.json", import.meta.url),
  new URL("../dist/plugin-server/package.json", import.meta.url),
);
