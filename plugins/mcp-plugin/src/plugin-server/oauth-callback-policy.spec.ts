import { describe, expect, it } from "vitest";
import { isAllowedOAuthCallback } from "../../dist/plugin-server/oauth-callback-policy.js";
import { validateOptions } from "../../dist/plugin-server/options.js";

const options = (callback: string) => ({
  publicUrl: "https://shop.example",
  allowedChannelIds: ["a"],
  oauth: {
    consentUrl: "https://shop.example/admin-ui/extensions/mcp-plugin/consent",
    clients: [
      { clientId: "opencode", name: "OpenCode", redirectUris: [callback] },
    ],
  },
});

describe("shared OAuth callback transport policy", () => {
  it.each([
    "https://client.example/callback",
    "https://client.example:8443/callback?existing=exact",
    "http://127.0.0.1:19876/callback",
    "http://[::1]:19876/callback",
    "http://127.0.0.1/callback?existing=exact",
    "http://[::1]/callback?code=opaque&state=unchanged",
  ])("preserves an allowed exact registration: %s", (callback) => {
    expect(isAllowedOAuthCallback(callback)).toBe(true);
    expect(
      validateOptions(options(callback)).oauth?.clients[0].redirectUris,
    ).toEqual([callback]);
  });

  it.each([
    "http://client.example/callback",
    "http://192.168.1.1/callback",
    "http://10.0.0.1/callback",
    "http://localhost:19876/callback",
    "http://127.0.0.1.evil.example/callback",
    "http://[::ffff:127.0.0.1]/callback",
    "http://[0:0:0:0:0:0:0:1]/callback",
    "http://127.1/callback",
    "http://2130706433/callback",
    "http://0x7f000001/callback",
    "http://0177.0.0.1/callback",
    "http://%31%32%37.0.0.1/callback",
    "http://127.0.0.1./callback",
    "http://user:pass@127.0.0.1/callback",
    "http://@127.0.0.1/callback",
    "https://@client.example/callback",
    "https://user@client.example/callback",
    "http://127.0.0.1/callback#",
    "https://client.example/callback#",
    "https://client.example/callback#fragment",
    "http://127.0.0.1\\@evil.example/callback",
    " http://127.0.0.1/callback",
    "http://127.0.0.\t1/callback",
    "http://127.0.0.1:99999/callback",
    "http://127.0.0.1:/callback",
    "javascript:alert(1)",
    "//127.0.0.1/callback",
    "not-a-url",
  ])("rejects unsafe registration and navigation: %s", (callback) => {
    expect(isAllowedOAuthCallback(callback)).toBe(false);
    expect(() => validateOptions(options(callback))).toThrow();
  });

  it("fails closed on non-string API values", () => {
    for (const value of [undefined, null, {}, 123])
      expect(isAllowedOAuthCallback(value)).toBe(false);
  });
});
