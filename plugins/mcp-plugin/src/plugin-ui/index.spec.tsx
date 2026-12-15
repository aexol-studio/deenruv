import React from "react";
import { describe, expect, it, vi } from "vitest";
import { createMcpUIPlugin, type McpUIOptions } from "./index.js";
import en from "./locales/en.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: () => undefined,
  useCallback: (callback: unknown) => callback,
}));

vi.mock("@deenruv/react-ui-devkit", () => ({
  BASE_GROUP_ID: { SETTINGS: "settings" },
  createDeenruvUIPlugin: (plugin: unknown) => plugin,
  useSettings: () => undefined,
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
  Badge: "span",
  Button: "button",
  Card: "article",
  CardContent: "div",
  Checkbox: "checkbox",
  Input: "input",
  Label: "label",
  Spinner: "span",
}));

interface ElementProps {
  children?: React.ReactNode;
  htmlFor?: string;
  id?: string;
  disabled?: boolean;
  checked?: boolean;
}

function elements(node: React.ReactNode): React.ReactElement<ElementProps>[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<ElementProps>(child)
      ? [child, ...elements(child.props.children)]
      : [],
  );
}

function managementForm() {
  const plugin = createMcpUIPlugin({ serverUrl: "https://shop.example" });
  const page = plugin.pages?.find(({ path }) => path === "")?.element;
  if (
    !React.isValidElement<McpUIOptions>(page) ||
    typeof page.type !== "function"
  )
    throw new Error("Missing MCP management page");
  const View = page.type as React.FunctionComponent<McpUIOptions>;
  const view = View(page.props);
  if (!React.isValidElement(view)) throw new Error("Missing management view");
  const form = elements(view).find(({ type }) => type === "form");
  if (!form) throw new Error("Missing connection form");
  return elements(form);
}

describe("MCP connection form", () => {
  it("keeps every label directly before its own field, in the same group", () => {
    const pairs = managementForm().flatMap(({ props }) => {
      const [label, field] = React.Children.toArray(props.children);
      if (!React.isValidElement<ElementProps>(label) || !label.props.htmlFor)
        return [];
      if (!React.isValidElement<ElementProps>(field))
        throw new Error("Missing field");
      expect(label.props.htmlFor).toBe(field.props.id);
      return [field.props.id];
    });
    expect(pairs.sort()).toEqual([
      "mcp-channel",
      "mcp-days",
      "mcp-name",
      "mcp-recipient",
    ]);
  });

  it("does not display any permission as granted before selecting a recipient", () => {
    const form = managementForm();
    const options = form.filter(({ type }) => type === "checkbox");
    expect(options).toHaveLength(4);
    for (const { props } of options)
      expect(props).toMatchObject({ checked: false, disabled: true });
    expect(form.find(({ type }) => type === "legend")?.props.children).toBe(
      "permissions",
    );
  });

  it.each([en, pl])("provides guidance in $title", (locale) => {
    for (const key of [
      "newConnection",
      "connections",
      "permissions",
      "selectScopes",
      "noScopes",
      "endpoint",
      "bearerTitle",
      "oauthTitle",
    ] as const)
      expect(locale[key].trim()).not.toBe("");
  });
});
