import { describe, expect, it } from "vitest";
import {
  effectiveScopes,
  newToken,
  provisionSchema,
  RequestBudget,
  salesRange,
  tokenDigest,
} from "../../dist/plugin-server/policy.js";
import { aggregateSales } from "../../dist/plugin-server/business.service.js";
import { validateOptions } from "../../dist/plugin-server/options.js";

describe("fail-closed authorization and bounds", () => {
  const connection = {
    scopes: ["sales:read", "orders:read", "catalog:read"] as (
      | "sales:read"
      | "orders:read"
      | "catalog:read"
    )[],
    channelId: "a",
    expiresAt: new Date("2099-01-01"),
    revokedAt: null,
  };
  const owner = {
    active: true,
    roles: [{ permissions: ["ReadOrder"], channelIds: ["a"] }],
  };
  it("intersects owner permissions, scopes and channel allowlist", () => {
    expect(effectiveScopes(connection, owner, ["a"])).toEqual([
      "sales:read",
      "orders:read",
    ]);
    expect(effectiveScopes(connection, owner, ["b"])).toEqual([]);
    expect(
      effectiveScopes(
        connection,
        {
          ...owner,
          roles: [{ permissions: ["SuperAdmin"], channelIds: ["b"] }],
        },
        ["a"],
      ),
    ).toEqual([]);
    expect(effectiveScopes(connection, { ...owner, roles: [] }, ["a"])).toEqual(
      [],
    );
  });
  it("denies deleted, revoked and expired owners/connections", () => {
    expect(
      effectiveScopes(connection, { ...owner, active: false }, ["a"]),
    ).toEqual([]);
    expect(
      effectiveScopes({ ...connection, revokedAt: new Date() }, owner, ["a"]),
    ).toEqual([]);
    expect(
      effectiveScopes({ ...connection, expiresAt: new Date(0) }, owner, ["a"]),
    ).toEqual([]);
  });
  it("hashes high-entropy one-time secrets", () => {
    const first = newToken();
    const second = newToken();
    expect(first.token).toMatch(/^dmcp_[A-Za-z0-9_-]{43}$/);
    expect(first.digest).toBe(tokenDigest(first.token));
    expect(first.digest).not.toContain(first.token);
    expect(first.token).not.toBe(second.token);
  });
  it("rejects unknown scopes, channels as caller tool inputs, unbounded ranges and deployment origins", () => {
    expect(
      provisionSchema.safeParse({
        name: "demo",
        channelId: "a",
        scopes: ["orders:write"],
        expiresInDays: 1,
      }).success,
    ).toBe(false);
    expect(() =>
      salesRange({ from: "2026-01-01T00:00:00Z", to: "2026-03-01T00:00:00Z" }),
    ).toThrow();
    expect(() =>
      salesRange({ from: "2026-01-01", to: "2026-01-02" }),
    ).toThrow();
    expect(() =>
      validateOptions({
        publicUrl: "http://store.example",
        allowedChannelIds: ["a"],
      }),
    ).toThrow();
    expect(() =>
      validateOptions({
        publicUrl: "https://store.example",
        allowedChannelIds: [],
      }),
    ).toThrow();
  });
  it("checks aggregate numeric overflow and keeps currencies separate", () => {
    expect(
      aggregateSales([
        { currency: "PLN", state: "Shipped", count: "1000", gross: "100000" },
      ])[0].grossMinorUnits,
    ).toBe(100000);
    expect(() =>
      aggregateSales([
        {
          currency: "PLN",
          state: "Shipped",
          count: "1",
          gross: "9007199254740992",
        },
      ]),
    ).toThrow();
  });
  it("keeps OAuth opt-in and rejects foreign consent hosts, unsafe callbacks and duplicate clients", () => {
    const options = {
      publicUrl: "https://shop.example",
      allowedChannelIds: ["a"],
      oauth: {
        consentUrl:
          "https://shop.example/admin-ui/extensions/mcp-plugin/consent",
        clients: [
          {
            clientId: "client",
            name: "Client",
            redirectUris: ["https://chatgpt.com/connector/oauth/exact"],
          },
        ],
      },
    };
    expect(validateOptions(options).oauth?.clients[0].clientId).toBe("client");
    expect(
      validateOptions({
        publicUrl: options.publicUrl,
        allowedChannelIds: ["a"],
      }).oauth,
    ).toBeUndefined();
    expect(() =>
      validateOptions({
        ...options,
        oauth: { ...options.oauth, consentUrl: "https://evil.example/consent" },
      }),
    ).toThrow();
    expect(() =>
      validateOptions({
        ...options,
        oauth: {
          ...options.oauth,
          clients: [...options.oauth.clients, ...options.oauth.clients],
        },
      }),
    ).toThrow();
    expect(() =>
      validateOptions({
        ...options,
        oauth: {
          ...options.oauth,
          clients: [
            {
              ...options.oauth.clients[0],
              redirectUris: ["http://chatgpt.com/connector/oauth/exact"],
            },
          ],
        },
      }),
    ).toThrow();
  });
  it("resets rate windows and denies requests over the budget", () => {
    const budget = new RequestBudget();
    expect(budget.consume("id", 1, 0)).toBe(true);
    expect(budget.consume("id", 1, 1)).toBe(false);
    expect(budget.consume("id", 1, 60001)).toBe(true);
  });
});
