import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDialog } from "./createDialogFunction.js";
import {
  CLOSED_WITHOUT_RESOLUTION,
  createDialogFromComponent,
  type DialogComponentProps,
} from "./createDialogFromComponentFunction.js";

const root = vi.hoisted(() => ({ render: vi.fn(), unmount: vi.fn() }));
vi.mock("react-dom/client", () => ({ createRoot: () => root }));
vi.mock("@/components/index.js", () => ({
  Button: "button",
  Dialog: "dialog-root",
  DialogContent: "dialog-content",
  DialogDescription: "p",
  DialogFooter: "footer",
  DialogHeader: "header",
  DialogTitle: "h2",
}));

// A strict ownership model: removing a node from the wrong parent throws,
// just as the DOM does. React rendering is mocked; this is not a browser repro.
class Parent {
  children = new Set<Container>();
  appendChild(node: Container) {
    node.parentNode?.removeChild(node);
    this.children.add(node);
    node.parentNode = this;
  }
  removeChild = vi.fn((node: Container) => {
    if (!this.children.delete(node)) throw new Error("NotFoundError");
    node.parentNode = null;
  });
}

class Container {
  parentNode: Parent | null = null;
  setAttribute = vi.fn();
}

type ContentProps = {
  children: React.ReactElement<DialogComponentProps<string, string>>;
  onInteractOutside?: (event: globalThis.Event) => void;
  onEscapeKeyDown?: (event: globalThis.Event) => void;
};
type DialogProps = {
  onOpenChange: (open: boolean) => void;
  children: React.ReactElement<ContentProps>;
};
const dialog = () =>
  root.render.mock.lastCall?.[0] as React.ReactElement<DialogProps>;
const content = () => dialog().props.children.props;
const componentProps = () => content().children.props;
const Fixture: React.FC<DialogComponentProps<string, string>> = () => null;
const simpleButton = () => {
  const children = React.Children.toArray(content().children);
  const footer = children[children.length - 1] as React.ReactElement<{
    children: React.ReactElement<{ onClick: () => void }>[];
  }>;
  return footer.props.children[0].props.onClick;
};

// Model Radix's cancelable event followed by onDismiss/onOpenChange.
const dismiss = (kind: "onInteractOutside" | "onEscapeKeyDown") => {
  const event = new globalThis.Event("dismiss", { cancelable: true });
  content()[kind]?.(event);
  if (!event.defaultPrevented) dialog().props.onOpenChange(false);
  return event;
};

describe("imperative dialog lifecycle", () => {
  let body: Parent;
  let container: Container;

  beforeEach(() => {
    vi.resetAllMocks();
    body = new Parent();
    container = new Container();
    vi.stubGlobal("document", {
      body,
      createElement: () => container,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("unmounts a simple dialog once when competing dismissal handlers run", async () => {
    const result = createDialog({});
    const handlers = dialog().props;
    dismiss("onEscapeKeyDown");
    handlers.onOpenChange(false);
    await expect(result).resolves.toBe(false);
    expect(root.unmount).toHaveBeenCalledTimes(1);
    expect(body.removeChild).toHaveBeenCalledTimes(1);
  });

  it("allows only the first button callback and settlement, including reentrant close", async () => {
    const onClick = vi.fn(() => {
      dialog().props.onOpenChange(false);
      return "saved";
    });
    const result = createDialog<string>({
      buttons: [{ label: "Save", onClick }],
    });
    const click = simpleButton();
    click();
    click();
    await expect(result).resolves.toBe("saved");
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(root.unmount).toHaveBeenCalledTimes(1);
    expect(body.removeChild).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed callback visible and retryable without suppressing its error", async () => {
    const failure = new Error("validation failed");
    const onClick = vi
      .fn()
      .mockImplementationOnce(() => {
        throw failure;
      })
      .mockReturnValue("saved");
    const result = createDialog<string>({
      buttons: [{ label: "Save", onClick }],
    });
    expect(simpleButton()).toThrow(failure);
    expect(root.unmount).not.toHaveBeenCalled();
    expect(body.children.has(container)).toBe(true);
    simpleButton()();
    await expect(result).resolves.toBe("saved");
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(root.unmount).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, false, "selected"])(
    "preserves button returnValue=%s",
    async (returnValue) => {
      const result = createDialog({
        buttons: [{ label: "Confirm", returnValue }],
      });
      simpleButton()();
      await expect(result).resolves.toBe(
        returnValue === undefined ? true : returnValue,
      );
      expect(root.unmount).toHaveBeenCalledTimes(1);
    },
  );

  it.each([false, true])(
    "preserves an asynchronous button result (reject=%s) despite later close",
    async (reject) => {
      let resolvePending: (value: string) => void = () => {
        throw new Error("Promise executor did not run");
      };
      let rejectPending: (error: Error) => void = () => {
        throw new Error("Promise executor did not run");
      };
      const pending = new Promise<string>((resolve, reject) => {
        resolvePending = resolve;
        rejectPending = reject;
      });
      const onClick = vi.fn(() => pending);
      const outcome = createDialog<string>({
        buttons: [{ label: "Save", onClick }],
      }).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      const click = simpleButton();
      click();
      click();
      dialog().props.onOpenChange(false);
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(root.unmount).toHaveBeenCalledTimes(1);
      const failure = new Error("async callback failed");
      if (reject) rejectPending(failure);
      else resolvePending("saved");
      await expect(outcome).resolves.toEqual(
        reject ? { error: failure } : { value: "saved" },
      );
    },
  );

  it.each(["resolve", "reject", "close"] as const)(
    "settles once for %s despite competing handlers and reentrant unmount",
    async (action) => {
      const result = createDialogFromComponent(Fixture, "input");
      const outcome = result.then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      const props = componentProps();
      root.unmount.mockImplementationOnce(() => props.close());
      if (action === "resolve") props.resolve("saved");
      if (action === "reject") props.reject("validation failed");
      if (action === "close") props.close();
      props.resolve("too late");
      props.reject("too late");
      props.close();
      dialog().props.onOpenChange(false);
      if (action === "resolve")
        await expect(outcome).resolves.toEqual({ value: "saved" });
      if (action === "reject")
        await expect(outcome).resolves.toEqual({ error: "validation failed" });
      if (action === "close")
        await expect(outcome).resolves.toEqual({
          error: new Error(CLOSED_WITHOUT_RESOLUTION),
        });
      expect(root.unmount).toHaveBeenCalledTimes(1);
      expect(body.removeChild).toHaveBeenCalledTimes(1);
    },
  );

  it.each([false, true])(
    "handles an externally detached container (simple=%s)",
    async (simple) => {
      const result = simple
        ? createDialog({})
        : createDialogFromComponent(Fixture, "input");
      const outcome = result.catch((error: unknown) => error);
      body.removeChild(container);
      dialog().props.onOpenChange(false);
      dialog().props.onOpenChange(false);
      await outcome;
      expect(root.unmount).toHaveBeenCalledTimes(1);
      expect(body.removeChild).toHaveBeenCalledTimes(1);
    },
  );

  it("removes the owned container from its current parent, not necessarily body", async () => {
    const result = createDialogFromComponent(Fixture, "input");
    const parent = new Parent();
    parent.appendChild(container);
    componentProps().resolve("saved");
    await expect(result).resolves.toBe("saved");
    expect(parent.removeChild).toHaveBeenCalledTimes(1);
    expect(parent.children.size).toBe(0);
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    "honors outside=%s and Escape=%s independently",
    async (preventOutsideClose, preventEscapeClose) => {
      for (const [kind, blocked] of [
        ["onInteractOutside", preventOutsideClose],
        ["onEscapeKeyDown", preventEscapeClose],
      ] as const) {
        root.unmount.mockClear();
        const result = createDialogFromComponent(Fixture, "input", {
          preventOutsideClose,
          preventEscapeClose,
        });
        const outcome = result.catch((error: unknown) => error);
        expect(dismiss(kind).defaultPrevented).toBe(blocked);
        expect(root.unmount).toHaveBeenCalledTimes(blocked ? 0 : 1);
        // Explicit close (including the dialog's X button) is not an outside interaction.
        dialog().props.onOpenChange(false);
        await expect(outcome).resolves.toEqual(
          new Error(CLOSED_WITHOUT_RESOLUTION),
        );
        expect(root.unmount).toHaveBeenCalledTimes(1);
      }
    },
  );
});
