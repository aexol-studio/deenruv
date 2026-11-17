import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { createMcpUIPlugin } from "../../dist/plugin-ui/index.js";

describe("optional UI through its supported bundler", () => {
  it("imports onboarding locales and registers consent separately from management navigation", () => {
    const plugin = createMcpUIPlugin({ serverUrl: "https://shop.example" });
    expect(plugin.name).toBe("mcp-plugin");
    expect(plugin.pages?.map((page) => page.path)).toEqual(["", "consent"]);
    expect(plugin.navMenuLinks?.map((link) => link.href)).toEqual([""]);
    expect(plugin.translations?.data.en).toBeTruthy();
    expect(plugin.translations?.data.pl).toBeTruthy();
    expect(
      readFileSync(
        new URL("../../dist/plugin-ui/styles.css", import.meta.url),
        "utf8",
      ),
    ).toContain('@source "./**/*.js"');
  });
});
