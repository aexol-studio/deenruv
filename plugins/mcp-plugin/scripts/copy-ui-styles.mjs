import { copyFileSync } from "node:fs";
import { URL } from "node:url";

copyFileSync(
  new URL("../src/plugin-ui/styles.css", import.meta.url),
  new URL("../dist/plugin-ui/styles.css", import.meta.url),
);
