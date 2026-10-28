import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DialogContent } from "./dialog.js";
import { AlertDialogContent } from "./alert-dialog.js";

vi.mock("@radix-ui/react-dialog", () => ({
  Root: "section",
  Trigger: "button",
  Portal: ({ children }: React.PropsWithChildren) => children,
  Overlay: "aside",
  Content: "article",
  Close: "button",
  Title: "h2",
  Description: "p",
}));

vi.mock("@radix-ui/react-alert-dialog", () => ({
  Root: "section",
  Trigger: "button",
  Portal: ({ children }: React.PropsWithChildren) => children,
  Overlay: "aside",
  Content: "article",
  Title: "h2",
  Description: "p",
  Action: "button",
  Cancel: "button",
}));

vi.mock("@/lib/utils", () => ({
  cn: (...values: Array<string | undefined>) =>
    values.filter(Boolean).join(" "),
}));

vi.mock("@/utils", () => ({ buttonVariants: () => "button" }));

describe.each([
  ["Dialog", DialogContent],
  ["AlertDialog", AlertDialogContent],
] as const)("%s portal translation defaults", (_name, Content) => {
  it("opts out at the portalled content while retaining caller classes and accessible name", () => {
    const html = renderToStaticMarkup(
      <Content className="caller-class" aria-label="Confirmation">
        Visible content
      </Content>,
    );
    expect(html).toContain('<article translate="no"');
    expect(html).toContain('class="notranslate ');
    expect(html).toContain("caller-class");
    expect(html).toContain('aria-label="Confirmation"');
    expect(html).toContain("Visible content");
  });

  it("retains the caller's explicit translate override", () => {
    const html = renderToStaticMarkup(<Content translate="yes" />);
    expect(html).toContain('<article translate="yes"');
  });
});
