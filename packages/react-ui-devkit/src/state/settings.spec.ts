import { CurrencyCode, LanguageCode } from "@deenruv/admin-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settingsStorage } from "./settingsStorage.js";

const key = "deenruv-admin-panel-storage";
const channel = {
  id: "test-channel",
  code: "test",
  token: "fake-channel-token",
  currencyCode: CurrencyCode.USD,
  defaultLanguageCode: LanguageCode.en,
  availableLanguageCodes: [LanguageCode.en, LanguageCode.pl],
};
const session = {
  token: "fake-session-token",
  isLoggedIn: true,
  selectedChannel: channel,
};

describe("settings persistence", () => {
  let values: Map<string, string>;
  let storage: {
    getItem: ReturnType<typeof vi.fn>;
    setItem: ReturnType<typeof vi.fn>;
    removeItem: ReturnType<typeof vi.fn>;
  };
  beforeEach(() => {
    vi.resetModules();
    values = new Map([["unrelated", "keep"]]);
    storage = {
      getItem: vi.fn((name: string) => values.get(name) ?? null),
      setItem: vi.fn((name: string, value: string) => values.set(name, value)),
      removeItem: vi.fn((name: string) => values.delete(name)),
    };
    vi.stubGlobal("localStorage", storage);
  });
  afterEach(() => vi.unstubAllGlobals());
  const loadStore = async () => (await import("./settings.js")).useSettings;
  const persist = (state: unknown, version: unknown = 0) =>
    values.set(key, JSON.stringify({ state, version }));

  it("preserves existing valid sessions and channel while repairing only malformed preferences", async () => {
    persist({
      ...session,
      language: "invalid",
      translationsLanguage: [],
      theme: {},
      availableLanguages: ["bad"],
    });
    const store = await loadStore();
    expect(store.persist.hasHydrated()).toBe(true);
    expect(store.getState()).toMatchObject({
      ...session,
      language: LanguageCode.en,
      translationsLanguage: LanguageCode.en,
      theme: "system",
      availableLanguages: [],
    });
    store.getState().setTheme("dark");
    const saved = JSON.parse(values.get(key)!);
    expect(saved.version).toBe(0);
    expect(saved.state).toMatchObject({
      ...session,
      theme: "dark",
      language: LanguageCode.en,
    });
    expect(values.get("unrelated")).toBe("keep");
  });

  it("retains valid preferences without converting a stale login flag into authentication", async () => {
    persist({
      isLoggedIn: true,
      language: LanguageCode.pl,
      translationsLanguage: LanguageCode.de,
      theme: "light",
      availableLanguages: [LanguageCode.pl],
    });
    const store = await loadStore();
    expect(store.getState()).toMatchObject({
      token: undefined,
      isLoggedIn: false,
      language: LanguageCode.pl,
      translationsLanguage: LanguageCode.de,
      theme: "light",
      availableLanguages: [LanguageCode.pl],
    });
  });

  it.each([
    { token: null, isLoggedIn: true },
    { token: {}, isLoggedIn: true },
    { token: "", isLoggedIn: true },
    { token: "  ", isLoggedIn: true },
    { token: "fake-token", isLoggedIn: "true" },
    { token: "fake-token" },
  ])("rejects invalid login fields %j", async (auth) => {
    persist(auth);
    const store = await loadStore();
    expect(store.getState().token).toBeUndefined();
    expect(store.getState().isLoggedIn).toBe(false);
  });

  it("does not promote an explicitly logged-out token to a logged-in session", async () => {
    persist({ token: "fake-token", isLoggedIn: false });
    const store = await loadStore();
    expect(store.getState().isLoggedIn).toBe(false);
    expect(store.getState().token).toBeUndefined();
  });

  it("ignores persisted actions and arbitrary keys, including prototype poisoning", async () => {
    values.set(
      key,
      '{"state":{"token":"fake-token","isLoggedIn":true,"logOut":"poison","setTheme":null,"unknown":"poison","__proto__":{"polluted":true}},"version":0}',
    );
    const store = await loadStore();
    expect(typeof store.getState().logOut).toBe("function");
    expect(typeof store.getState().setTheme).toBe("function");
    expect(store.getState()).not.toHaveProperty("unknown");
    expect(store.getState()).not.toHaveProperty("polluted");
    store.getState().logOut();
    expect(store.getState().isLoggedIn).toBe(false);
    const saved = JSON.parse(values.get(key)!);
    expect(saved.state).not.toHaveProperty("logOut");
    expect(saved.state).not.toHaveProperty("__proto__");
  });

  it.each([
    "{",
    "null",
    "[]",
    '"text"',
    '{"state":null}',
    '{"state":[]}',
    '{"state":{"isLoggedIn":true},"version":"0"}',
  ])("hydrates safely from malformed envelope %s", async (raw) => {
    values.set(key, raw);
    const store = await loadStore();
    expect(store.persist.hasHydrated()).toBe(true);
    expect(store.getState()).toMatchObject({
      token: undefined,
      isLoggedIn: false,
      theme: "system",
      language: LanguageCode.en,
    });
    expect(values.get("unrelated")).toBe("keep");
  });

  it("supports the existing unversioned envelope and preserves a valid noncurrent version in the adapter", async () => {
    values.set(key, JSON.stringify({ state: session }));
    const store = await loadStore();
    expect(store.getState().token).toBe("fake-session-token");
    persist(session, 42);
    expect(settingsStorage.getItem(key)).toMatchObject({
      state: session,
      version: 42,
    });
    expect(JSON.parse(values.get(key)!).version).toBe(42);
  });

  it.each([
    null,
    [],
    {},
    { ...channel, token: 3 },
    { ...channel, currencyCode: "invalid" },
    { ...channel, availableLanguageCodes: [null] },
  ])(
    "drops malformed channels without discarding valid authentication",
    async (selectedChannel) => {
      persist({ ...session, selectedChannel });
      const store = await loadStore();
      expect(store.getState()).toMatchObject({
        token: "fake-session-token",
        isLoggedIn: true,
        selectedChannel: undefined,
      });
    },
  );

  it("runtime updates and logout survive quota errors, removing only the stale settings session", async () => {
    persist(session);
    const store = await loadStore();
    storage.setItem.mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    expect(() => store.getState().setTheme("dark")).not.toThrow();
    expect(store.getState().theme).toBe("dark");
    expect(values.has(key)).toBe(true);
    expect(() => store.getState().logOut()).not.toThrow();
    expect(store.getState()).toMatchObject({
      token: undefined,
      isLoggedIn: false,
      selectedChannel: undefined,
    });
    expect(values.has(key)).toBe(false);
    expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(key);
    expect(values.get("unrelated")).toBe("keep");
  });

  it("runtime login and logout remain usable when the browser denies the storage getter", async () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("denied");
      },
    });
    const store = await loadStore();
    expect(store.persist.hasHydrated()).toBe(true);
    expect(() => store.getState().logIn("fake-runtime-token")).not.toThrow();
    expect(store.getState().isLoggedIn).toBe(true);
    expect(() => store.getState().logOut()).not.toThrow();
    expect(store.getState().token).toBeUndefined();
    expect(() => store.persist.clearStorage()).not.toThrow();
  });

  it("runtime logout survives simultaneous write and remove failures", async () => {
    persist(session);
    const store = await loadStore();
    storage.setItem.mockImplementation(() => {
      throw new Error("write denied");
    });
    storage.removeItem.mockImplementation(() => {
      throw new Error("remove denied");
    });
    expect(() => store.getState().logOut()).not.toThrow();
    expect(store.getState().isLoggedIn).toBe(false);
  });

  it("catches serialization failures independently from storage writes", () => {
    const value = {
      state: {},
      version: 0,
      toJSON: () => {
        throw new Error("cannot serialize");
      },
    };
    expect(() => settingsStorage.setItem(key, value)).not.toThrow();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
