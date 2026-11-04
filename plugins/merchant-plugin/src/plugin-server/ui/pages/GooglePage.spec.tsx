import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import { GooglePage as LegacyGooglePage } from "./GooglePage";
import { GooglePage as ModernGooglePage } from "../../../plugin-ui/pages/GooglePage";

const mocks = vi.hoisted(() => ({
  settings: vi.fn(),
  diagnostic: vi.fn(),
  history: vi.fn(),
  dataSources: vi.fn(),
  save: vi.fn(),
  cleanup: vi.fn(),
  sync: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../graphql/queries", () => ({
  getMerchantPlatformSettings: "settings",
  getGoogleMerchantDiagnostic: "diagnostic",
  getGoogleMerchantSyncHistory: "history",
}));
vi.mock("../../../plugin-ui/graphql/queries", () => ({
  getMerchantPlatformSettings: "settings",
  getGoogleMerchantDiagnostic: "diagnostic",
  getGoogleMerchantSyncHistory: "history",
  getGoogleMerchantDataSources: "dataSources",
}));
vi.mock("../graphql/mutations", () => ({
  saveMerchantPlatformSettings: "save",
  removeOrphanItems: "cleanup",
  sendAllProductsToMerchantPlatform: "sync",
}));
vi.mock("../../../plugin-ui/graphql/mutations", () => ({
  saveMerchantPlatformSettings: "save",
  removeOrphanItems: "cleanup",
  sendAllProductsToMerchantPlatform: "sync",
}));
vi.mock("@deenruv/admin-ui/core", () => ({ NotificationService: "toast" }));
vi.mock("@deenruv/admin-ui/react", () => ({
  PageDetailLayout: "section",
  useLazyQuery: (key: "settings" | "diagnostic" | "history") => [mocks[key]],
  useMutation: (key: "save" | "cleanup" | "sync") => [mocks[key]],
  useInjector: () => ({ success: mocks.success, error: mocks.error }),
}));
vi.mock("@deenruv/react-ui-devkit", () => ({
  Label: "label",
  Input: "input",
  PageBlock: "section",
  Select: "select",
  SelectContent: "optgroup",
  SelectItem: "option",
  SelectTrigger: "span",
  SelectValue: "span",
  Checkbox: "input",
  Button: "button",
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
  useLazyQuery: (
    key: "settings" | "diagnostic" | "history" | "dataSources",
  ) => [mocks[key]],
  useMutation: (key: "save" | "cleanup" | "sync") => [mocks[key]],
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const connected = {
  getMerchantPlatformInfo: [
    {
      isValidConnection: true,
      connectionStatus: "CONNECTED",
      productsCount: 42,
      issuesCount: 0,
    },
  ],
};

let view: ReactTestRenderer;
const button = (label: string): ReactTestInstance =>
  view.root
    .findAllByType("button")
    .find((node) => node.children.includes(label))!;
const snapshot = () => JSON.stringify(view.toJSON());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  mocks.settings.mockResolvedValue({
    getMerchantPlatformSettings: {
      entries: [{ key: "brand", value: "Saved brand" }],
    },
  });
  mocks.history.mockResolvedValue({ getMerchantSyncHistory: [] });
  mocks.dataSources.mockResolvedValue({ getGoogleMerchantDataSources: [] });
  mocks.save.mockResolvedValue({ saveMerchantPlatformSettings: true });
  mocks.sync.mockResolvedValue({});
  mocks.cleanup.mockResolvedValue({});
});

afterEach(async () => {
  await act(async () => view?.unmount());
});

describe.each([
  {
    name: "legacy",
    Page: LegacyGooglePage,
    test: "Test connection",
    pending: "Testing connection…",
    sync: "Synchronize all",
    cleanup: "Remove old items",
    unknown: "Not checked",
    disconnected: "Disconnected",
  },
  {
    name: "modern",
    Page: ModernGooglePage,
    test: "google.diagnostics.test",
    pending: "google.diagnostics.testing",
    sync: "google.sync.all",
    cleanup: "common.removeOldItems",
    unknown: "google.diagnostics.notChecked",
    disconnected: "common.disconnected",
  },
])(
  "$name Google Merchant page",
  ({ Page, test, pending, sync, cleanup, unknown, disconnected }) => {
    const mount = async () => {
      await act(async () => {
        view = create(<Page />);
      });
    };

    it("loads settings/history without diagnostics and shows unchecked rather than disconnected/zero counts", async () => {
      await mount();
      expect(mocks.settings).toHaveBeenCalledOnce();
      expect(mocks.history).toHaveBeenCalledOnce();
      expect(mocks.diagnostic).not.toHaveBeenCalled();
      expect(snapshot()).toContain(unknown);
      expect(snapshot()).not.toContain(disconnected);
      expect(snapshot()).toContain("—");
      expect(button(cleanup)).toBeDefined();
      expect(button(sync)).toBeDefined();
    });

    it("keeps test pending local and preserves edits when diagnostics finish", async () => {
      const request = deferred<typeof connected>();
      mocks.diagnostic.mockReturnValue(request.promise);
      await mount();
      let completion: Promise<void>;
      await act(async () => {
        completion = button(test).props.onClick();
      });

      expect(mocks.diagnostic).toHaveBeenCalledOnce();
      expect(button(pending).props.disabled).toBe(true);
      expect(button(pending).props["aria-busy"]).toBe(true);
      expect(button(sync).props.disabled).not.toBe(true);
      expect(button(cleanup).props.disabled).not.toBe(true);
      expect(
        view.root.findAll((node) => node.props.style?.zIndex === 10),
      ).toHaveLength(0);
      await act(async () => {
        view.root
          .findAllByType("input")[0]
          .props.onChange({ target: { value: "Unsaved edit" } });
      });
      await act(async () => {
        request.resolve(connected);
        await completion;
      });

      expect(view.root.findAllByType("input")[0].props.value).toBe(
        "Unsaved edit",
      );
      expect(mocks.settings).toHaveBeenCalledOnce();
      expect(button(test).props.disabled).toBe(false);
      expect(mocks.success).toHaveBeenCalledOnce();
    });

    it("reports rejected diagnostics locally without claiming success", async () => {
      const request = deferred<typeof connected>();
      mocks.diagnostic.mockReturnValue(request.promise);
      await mount();
      let completion: Promise<void>;
      await act(async () => {
        completion = button(test).props.onClick();
      });
      await act(async () => {
        request.reject(new Error("Diagnostic timed out"));
        await completion;
      });

      expect(snapshot()).toContain("Diagnostic timed out");
      expect(view.root.findAllByProps({ role: "alert" })).toHaveLength(1);
      expect(button(test).props.disabled).toBe(false);
      expect(mocks.error).toHaveBeenCalledWith("Diagnostic timed out");
      expect(mocks.success).not.toHaveBeenCalled();
      expect(snapshot()).toContain(unknown);
    });

    it("reports Google diagnostic failures rather than a success toast", async () => {
      mocks.diagnostic.mockResolvedValue({
        getMerchantPlatformInfo: [
          {
            isValidConnection: false,
            productsCount: 0,
            lastError: {
              code: "UNAUTHENTICATED",
              message: "Credentials rejected",
            },
          },
        ],
      });
      await mount();
      await act(async () => {
        await button(test).props.onClick();
      });
      expect(mocks.error).toHaveBeenCalledWith("Credentials rejected");
      expect(mocks.success).not.toHaveBeenCalled();
    });

    it("does not diagnose after settings save, sync or cleanup", async () => {
      await mount();
      await act(async () => {
        await view.root
          .findByType("form")
          .props.onSubmit({ preventDefault() {} });
      });
      await act(async () => {
        await button(sync).props.onClick();
      });
      await act(async () => {
        await button(cleanup).props.onClick();
      });
      expect(mocks.save).toHaveBeenCalledOnce();
      expect(mocks.sync).toHaveBeenCalledOnce();
      expect(mocks.cleanup).toHaveBeenCalledOnce();
      expect(mocks.diagnostic).not.toHaveBeenCalled();
      expect(mocks.settings).toHaveBeenCalledTimes(2);
      expect(mocks.history).toHaveBeenCalledTimes(4);
    });

    it("ignores a diagnostic for older saved settings after a save completes", async () => {
      const request = deferred<typeof connected>();
      mocks.diagnostic.mockReturnValue(request.promise);
      await mount();
      let completion: Promise<void>;
      await act(async () => {
        completion = button(test).props.onClick();
      });
      await act(async () => {
        await view.root
          .findByType("form")
          .props.onSubmit({ preventDefault() {} });
      });
      await act(async () => {
        request.resolve(connected);
        await completion;
      });
      expect(snapshot()).toContain(unknown);
      expect(snapshot()).not.toContain('"CONNECTED"');
      expect(button(test).props.disabled).toBe(false);
    });
  },
);
