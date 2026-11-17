import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OAuthConsentPage } from "./OAuthConsentPage.js";
import en from "./locales/en.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };

const hooks = vi.hoisted(() => ({
  values: [] as unknown[],
  setState: vi.fn(),
  translate: undefined as
    | ((key: string, options?: Record<string, unknown>) => string)
    | undefined,
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: () => [hooks.values.shift(), hooks.setState],
    useEffect: () => undefined,
    useCallback: (callback: unknown) => callback,
  };
});
vi.mock("@deenruv/react-ui-devkit", () => {
  const settings = { token: undefined, selectedChannel: undefined };
  return {
    Button: "button",
    Card: "article",
    CardContent: "div",
    Spinner: "span",
    Label: "label",
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) =>
        hooks.translate?.(key, options) ?? key,
    }),
    useSettings: Object.assign(
      (selector: (value: typeof settings) => unknown) => selector(settings),
      { getState: () => settings },
    ),
  };
});

function button(
  node: React.ReactNode,
  label: string,
): (() => void) | undefined {
  for (const child of React.Children.toArray(node)) {
    if (
      !React.isValidElement<{
        children?: React.ReactNode;
        onClick?: () => void;
      }>(child)
    )
      continue;
    if (child.type === "button" && child.props.children === label)
      return child.props.onClick;
    const found = button(child.props.children, label);
    if (found) return found;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  hooks.translate = undefined;
});

function elements(
  node: React.ReactNode,
): React.ReactElement<Record<string, unknown>>[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<Record<string, unknown>>(child)
      ? [child, ...elements(child.props.children as React.ReactNode)]
      : [],
  );
}
function text(node: React.ReactNode): string {
  return React.Children.toArray(node)
    .map((child) =>
      React.isValidElement<{ children?: React.ReactNode }>(child)
        ? text(child.props.children)
        : String(child),
    )
    .join(" ");
}
function view(
  options: {
    consent?: boolean;
    channels?: string[];
    metadata?: boolean;
    busy?: boolean;
    error?: boolean;
  } = {},
) {
  hooks.values = [
    options.consent === false
      ? undefined
      : {
          client: "Example assistant",
          scopes: [
            "sales:read",
            "orders:read",
            "catalog:read",
            "diagnostics:read",
          ],
          csrf: "csrf",
          channelIds: options.channels ?? ["a"],
          ...(options.metadata === false
            ? {}
            : { channels: [{ id: "a", name: "Main store" }] }),
        },
    (options.channels ?? ["a"])[0] ?? "",
    options.error ?? false,
    options.busy ?? false,
  ];
  vi.stubGlobal("window", {
    location: { href: "https://shop.example/consent" },
  });
  return OAuthConsentPage({ serverUrl: "https://shop.example" });
}

describe("consent presentation", () => {
  it.each([
    ["en", en],
    ["pl", pl],
  ] as const)(
    "renders distinct localized labels and descriptions in %s without namespace separators",
    (_, locale) => {
      const keys: string[] = [];
      hooks.translate = (key, options) => {
        keys.push(key);
        const value = key
          .split(".")
          .reduce<unknown>(
            (current, part) =>
              current && typeof current === "object"
                ? Reflect.get(current, part)
                : undefined,
            locale,
          );
        if (typeof value !== "string")
          throw new Error(`Missing locale key: ${key}`);
        return value.replace("{{id}}", String(options?.id ?? ""));
      };
      const rendered = text(view());
      for (const label of Object.values(locale.oauthScopeLabels))
        expect(rendered).toContain(label);
      for (const description of Object.values(locale.oauthScopeDescriptions))
        expect(rendered).toContain(description);
      expect(keys.every((key) => !key.includes(":"))).toBe(true);
      expect(rendered).toContain("Main store");
      expect(new Set(Object.values(locale.oauthScopeLabels)).size).toBe(4);
    },
  );
  it("keeps old channelIds responses usable with an explicit ID fallback", () => {
    const tree = view({ metadata: false });
    expect(text(tree)).toContain("oauthChannelFallback");
    expect(
      elements(tree).find((element) => element.type === "select")?.props,
    ).toMatchObject({
      value: "a",
      disabled: false,
      "aria-describedby": "oauth-channel-help",
    });
  });
  it("disables approval with no eligible channel but keeps denial available", () => {
    const tree = view({ channels: [] });
    expect(text(tree)).toContain("oauthNoChannel");
    const buttons = elements(tree).filter(
      (element) => element.type === "button",
    );
    expect(buttons.map((element) => element.props.disabled)).toEqual([
      true,
      false,
    ]);
  });
  it("announces loading and honest invalid/expired/general request errors", () => {
    expect(text(view({ consent: false }))).toContain("loading");
    const tree = view({ consent: false, error: true });
    expect(text(tree)).toContain("oauthRequestError");
    expect(
      elements(tree).some((element) => element.props.role === "alert"),
    ).toBe(true);
    expect(button(tree, "approve")).toBeUndefined();
  });
  it("announces submission, disables all controls and presents submission errors separately", () => {
    const tree = view({ busy: true });
    expect(text(tree)).toContain("oauthSubmitting");
    expect(
      elements(tree)
        .filter((element) =>
          ["button", "select"].includes(String(element.type)),
        )
        .every((element) => element.props.disabled),
    ).toBe(true);
    expect(text(view({ error: true }))).toContain("oauthSubmitError");
  });
});

async function decide(redirect: string, approve: boolean) {
  hooks.values = [
    {
      client: "OpenCode",
      scopes: ["catalog:read"],
      csrf: "csrf",
      channelIds: ["1"],
    },
    "1",
    false,
    false,
  ];
  const assign = vi.fn();
  vi.stubGlobal("window", {
    location: {
      href: `https://shop.example/consent?oauth_request=dmor_${"a".repeat(43)}`,
      assign,
    },
    __DEENRUV_SETTINGS__: { api: {} },
  });
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ redirect }),
  });
  vi.stubGlobal("fetch", fetch);
  const tree = OAuthConsentPage({ serverUrl: "https://shop.example" });
  const click = button(tree, approve ? "approve" : "deny");
  expect(click).toBeTypeOf("function");
  click?.();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  return { assign, fetch };
}

describe("consent decisions use the shared callback policy before navigation", () => {
  it.each([
    "https://client.example/callback?code=opaque&state=unchanged",
    "http://127.0.0.1:19876/callback?registered=1&code=opaque&state=unchanged",
    "http://[::1]:19876/callback?registered=1&code=opaque&state=unchanged",
  ])("navigates approval to %s", async (redirect) => {
    const { assign, fetch } = await decide(redirect, true);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
    expect(JSON.parse(fetch.mock.calls[0][1].body).approve).toBe(true);
  });
  it.each(["127.0.0.1", "[::1]"])(
    "navigates denial to HTTP %s without changing state",
    async (host) => {
      const redirect = `http://${host}:19876/callback?error=access_denied&state=unchanged`;
      const { assign, fetch } = await decide(redirect, false);
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
      expect(JSON.parse(fetch.mock.calls[0][1].body).approve).toBe(false);
    },
  );
  it.each([
    "http://public.example/callback?code=opaque",
    "http://127.0.0.1.evil.example/callback",
    "http://127.1:19876/callback",
    "http://@127.0.0.1:19876/callback",
    "https://client.example/callback#",
  ])("does not navigate unsafe API responses: %s", async (redirect) => {
    const { assign } = await decide(redirect, true);
    await vi.waitFor(() =>
      expect(hooks.setState.mock.calls).toEqual([
        [true],
        [false],
        [true],
        [false],
      ]),
    );
    expect(assign).not.toHaveBeenCalled();
  });
});
