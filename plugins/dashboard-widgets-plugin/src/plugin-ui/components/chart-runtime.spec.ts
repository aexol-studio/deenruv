import { createRequire } from "node:module";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";

const widgetRequire = createRequire(import.meta.url);
const devkitRequire = createRequire(
  new URL(
    "../../../../../packages/react-ui-devkit/package.json",
    import.meta.url,
  ),
);

describe("dashboard chart runtime", () => {
  it("shares Recharts context between widget charts and devkit containers/tooltips", () => {
    // Matching types or major versions alone cannot guarantee shared React context.
    // Resolve from both packages, just as the consumer's bundler does.
    expect(widgetRequire.resolve("recharts")).toBe(
      devkitRequire.resolve("recharts"),
    );
    expect(widgetRequire("recharts").ResponsiveContainer).toBe(
      devkitRequire("recharts").ResponsiveContainer,
    );
    expect(widgetRequire("recharts").Tooltip).toBe(
      devkitRequire("recharts").Tooltip,
    );
  });
});
