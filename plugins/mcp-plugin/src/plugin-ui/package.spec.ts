import { describe, expect, it } from "vitest";
import { createMcpUIPlugin } from "../../dist/plugin-ui/index.js";

describe("optional UI through its supported bundler", () => {
  it("imports onboarding locales and registers consent separately from management navigation", () => {
    const plugin = createMcpUIPlugin({ serverUrl: "https://shop.example" });
    expect(plugin.name).toBe("mcp-plugin");
    expect(plugin.pages?.map((page) => page.path)).toEqual(["", "consent"]);
    expect(plugin.navMenuLinks?.map((link) => link.href)).toEqual([""]);
    expect(plugin.translations?.data.en).toBeTruthy();
    expect(plugin.translations?.data.pl).toBeTruthy();
  });
});
