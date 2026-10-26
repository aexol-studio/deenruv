import React, { StrictMode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocalStorage } from "./useLocalStorage.js";
import {
  isColumnOrder,
  isColumnVisibility,
} from "../components/templates/DetailList/tablePreferences.js";

describe("useLocalStorage", () => {
  let renderer: ReactTestRenderer | undefined;
  let values: Map<string, string>;
  let storage: {
    getItem: ReturnType<typeof vi.fn>;
    setItem: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    values = new Map();
    storage = {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });
  afterEach(async () => {
    await act(() => renderer?.unmount());
    renderer = undefined;
    vi.unstubAllGlobals();
  });

  async function mount<T>(
    key: string,
    fallback: T,
    validate?: (value: unknown) => value is T,
    strict = false,
  ) {
    let result: ReturnType<typeof useLocalStorage<T>> | undefined;
    function Probe({ storageKey }: { storageKey: string }) {
      result = useLocalStorage(storageKey, fallback, validate);
      return null;
    }
    const element = (storageKey: string) =>
      strict
        ? React.createElement(
            StrictMode,
            null,
            React.createElement(Probe, { storageKey }),
          )
        : React.createElement(Probe, { storageKey });
    await act(() => {
      renderer = create(element(key));
    });
    return {
      get state() {
        return result![0];
      },
      get set() {
        return result![1];
      },
      changeKey: async (storageKey: string) => {
        await act(() => renderer?.update(element(storageKey)));
      },
    };
  }

  it("keeps the two-argument API and functional updates working when reads and writes fail", async () => {
    storage.getItem.mockImplementation(() => {
      throw new Error("read denied");
    });
    storage.setItem.mockImplementation(() => {
      throw new Error("quota");
    });
    const hook = await mount("counter", 2);
    const setter = hook.set;
    await act(() => {
      hook.set((value) => value + 1);
      hook.set((value) => value + 1);
    });
    expect(hook.state).toBe(4);
    expect(hook.set).toBe(setter);
    expect(storage.setItem).toHaveBeenLastCalledWith("counter-v1", "4");
  });

  it("survives a denied storage getter without exposing stored data in diagnostics", async () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("denied");
      },
    });
    const hook = await mount("counter", 0);
    await act(() => hook.set((value) => value + 1));
    expect(hook.state).toBe(1);
  });

  it("survives serialization failure and can persist again after an in-memory update", async () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;
    const hook = await mount("object", circular);
    expect(hook.state).toBe(circular);
    expect(storage.setItem).not.toHaveBeenCalled();
    await act(() => hook.set({}));
    expect(values.get("object-v1")).toBe("{}");
  });

  it.each(["{", "null", '"id"', "{}", "[1]"])(
    "repairs invalid order %s only at the matching versioned key",
    async (raw) => {
      values.set("products-table-order-v1", raw);
      values.set("products-table-order-v2", '["future"]');
      values.set("orders-table-order-v1", '["code"]');
      values.set("unrelated", "keep");
      const hook = await mount("products-table-order", [], isColumnOrder);
      expect(hook.state).toEqual([]);
      expect(values.get("products-table-order-v1")).toBe("[]");
      expect(values.get("products-table-order-v2")).toBe('["future"]');
      expect(values.get("orders-table-order-v1")).toBe('["code"]');
      expect(values.get("unrelated")).toBe("keep");
    },
  );

  it.each(["null", "[]", '"id"', '{"id":"false"}'])(
    "repairs invalid visibility %s",
    async (raw) => {
      values.set("table-visibility-v1", raw);
      const hook = await mount(
        "table-visibility",
        { id: true },
        isColumnVisibility,
      );
      expect(hook.state).toEqual({ id: true });
      expect(values.get("table-visibility-v1")).toBe('{"id":true}');
    },
  );

  it("preserves valid preferences, switches keys without copying old state, and supports StrictMode", async () => {
    values.set("first-v1", '["code","name"]');
    values.set("second-v1", '["createdAt"]');
    const hook = await mount("first", [], isColumnOrder, true);
    expect(hook.state).toEqual(["code", "name"]);
    await act(() => hook.set((previous) => [...previous, "id"]));
    storage.setItem.mockClear();
    await hook.changeKey("second");
    expect(hook.state).toEqual(["createdAt"]);
    expect(
      storage.setItem.mock.calls.every(
        ([key, value]) => key !== "second-v1" || value === '["createdAt"]',
      ),
    ).toBe(true);
    await hook.changeKey("first");
    expect(hook.state).toEqual(["code", "name", "id"]);
    expect(values.get("second-v1")).toBe('["createdAt"]');
  });

  it("uses the new key's fallback rather than the previous key's state", async () => {
    values.set("first-v1", "8");
    const hook = await mount("first", 1);
    await hook.changeKey("missing");
    expect(hook.state).toBe(1);
    expect(values.get("missing-v1")).toBe("1");
    expect(values.get("first-v1")).toBe("8");
  });

  it("preserves valid false visibility flags", async () => {
    values.set("visibility-v1", '{"id":true,"name":false}');
    const hook = await mount("visibility", {}, isColumnVisibility);
    expect(hook.state).toEqual({ id: true, name: false });
  });
});
