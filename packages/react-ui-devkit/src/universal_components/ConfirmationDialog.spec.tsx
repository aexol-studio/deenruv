import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfirmationDialog } from "./ConfirmationDialog.js";

vi.mock("@/components/atoms/alert-dialog.js", () => ({
  AlertDialog: "section",
  AlertDialogTrigger: ({ children }: React.PropsWithChildren) => children,
  AlertDialogContent: "article",
  AlertDialogHeader: "header",
  AlertDialogTitle: "h2",
  AlertDialogDescription: "p",
  AlertDialogFooter: "footer",
  AlertDialogCancel: "button",
  AlertDialogAction: "button",
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// These structural checks complement the real-browser text replacement regression:
// translators may replace text, so the description must own it separately from siblings.
describe("ConfirmationDialog translation boundary", () => {
  it.each(["Delete this item?", undefined, ""])(
    "isolates description %s from additional interactive content",
    (description) => {
      const html = renderToStaticMarkup(
        <ConfirmationDialog
          description={description}
          additionalElement={<input aria-label="Confirmation input" />}
          onConfirm={vi.fn()}
        >
          <button>Delete</button>
        </ConfirmationDialog>,
      );

      expect(html).toContain(
        `<span>${description || "confirmationDialog.description"}</span><input aria-label="Confirmation input"`,
      );
      expect(html).toContain("confirmationDialog.confirmBtn");
      expect(html).toContain("confirmationDialog.cancelBtn");
    },
  );

  it("keeps the same text-owning boundary when no additional content is supplied", () => {
    const html = renderToStaticMarkup(
      <ConfirmationDialog description="Delete?" onConfirm={vi.fn()}>
        <button>Delete</button>
      </ConfirmationDialog>,
    );
    expect(html).toContain(
      '<p class="flex flex-col gap-4"><span>Delete?</span></p>',
    );
  });
});
