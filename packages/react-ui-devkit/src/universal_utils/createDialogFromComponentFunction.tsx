import React from "react";
import { createRoot } from "react-dom/client";
import { Dialog, DialogContent } from "@/components/index.js";

export type DialogComponentProps<T, K = any> = {
  data: K;
  resolve: (value: T) => void;
  reject: (reason?: any) => void;
  close: () => void;
};

export const CLOSED_WITHOUT_RESOLUTION = "CLOSED_WITHOUT_RESOLUTION";

type InferDialogProps<C> =
  C extends React.ComponentType<DialogComponentProps<infer T, infer K>>
    ? { returnType: T; dataType: K }
    : never;

export function createDialogFromComponent<
  C extends React.ComponentType<DialogComponentProps<any, any>>,
>(
  DialogComponent: C,
  data: InferDialogProps<C>["dataType"],
  options: {
    preventOutsideClose?: boolean;
    preventEscapeClose?: boolean;
    className?: string;
  } = {},
): Promise<InferDialogProps<C>["returnType"]> {
  return new Promise((resolve, reject) => {
    const container = document.createElement("div");
    container.setAttribute("data-dialog-container", "true");
    document.body.appendChild(container);

    const root = createRoot(container);
    let settled = false;

    const cleanup = () => {
      root.unmount();
      if (container.parentNode) {
        container.parentNode.removeChild(container);
      }
    };

    const settle = (finish: () => void) => {
      if (settled) return;
      // Claim settlement before unmount, whose effect cleanup may call close.
      settled = true;
      cleanup();
      finish();
    };

    const handleClose = () => {
      settle(() => reject(new Error(CLOSED_WITHOUT_RESOLUTION)));
    };

    const handleResolve = (value: InferDialogProps<C>["returnType"]) => {
      settle(() => resolve(value));
    };

    const props = {
      data,
      resolve: handleResolve,
      reject: (reason?: any) => {
        settle(() => reject(reason));
      },
      close: handleClose,
    } as React.ComponentProps<C>;

    root.render(
      <Dialog open={true} onOpenChange={(open) => !open && handleClose()}>
        <DialogContent
          onInteractOutside={
            options.preventOutsideClose
              ? (event) => event.preventDefault()
              : undefined
          }
          onEscapeKeyDown={
            options.preventEscapeClose
              ? (event) => event.preventDefault()
              : undefined
          }
          className={options.className}
        >
          {React.createElement(DialogComponent, props)}
        </DialogContent>
      </Dialog>,
    );
  });
}
