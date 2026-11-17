import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OAuthConsentPage } from "./OAuthConsentPage.js";

const hooks = vi.hoisted(() => ({
  values: [] as unknown[],
  setState: vi.fn(),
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
    Label: "label",
    useTranslation: () => ({ t: (key: string) => key }),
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
