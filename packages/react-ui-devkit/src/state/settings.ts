import type { ChannelType } from "../selectors/BaseSelectors.js";
import { LanguageCode } from "@deenruv/admin-types";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { sanitizeSettings, settingsStorage } from "./settingsStorage.js";

export const SETTINGS_LOCAL_STORAGE_KEY = "deenruv-admin-panel-storage";
type ThemeType = "dark" | "light" | "system";

export interface Settings {
  language: LanguageCode;
  translationsLanguage: LanguageCode;
  token: string | undefined;
  isLoggedIn: boolean;
  selectedChannel: ChannelType | undefined;
  theme: ThemeType;
  availableLanguages: LanguageCode[];
}

interface Actions {
  setLanguage(language: LanguageCode): void;
  logIn(token: string): void;
  logOut(): void;
  setSelectedChannel(selectedChannel: ChannelType): void;
  setTheme(theme: ThemeType): void;
  setTranslationsLanguage(code: LanguageCode): void;
  setAvailableLanguages(languages: LanguageCode[]): void;
}

export const useSettings = create<Settings & Actions>()(
  persist<Settings & Actions, [], [], Partial<Settings>>(
    (set) => ({
      translationsLanguage: LanguageCode.en,
      language: LanguageCode.en,
      token: undefined,
      isLoggedIn: false,
      selectedChannel: undefined,
      theme: "system",
      availableLanguages: [],
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => {
        window.__DEENRUV_SETTINGS__.i18n.changeLanguage(language);
        set({ language });
      },
      logIn: (token) => set({ token, isLoggedIn: true }),
      logOut: () =>
        set({
          token: undefined,
          selectedChannel: undefined,
          isLoggedIn: false,
        }),
      setSelectedChannel: (selectedChannel) => set({ selectedChannel }),
      setTranslationsLanguage: (translationsLanguage) =>
        set({ translationsLanguage }),
      setAvailableLanguages: (availableLanguages) =>
        set({ availableLanguages }),
    }),
    {
      name: SETTINGS_LOCAL_STORAGE_KEY,
      storage: settingsStorage,
      partialize: sanitizeSettings,
      merge: (persisted, current) => ({
        ...current,
        ...sanitizeSettings(persisted),
      }),
    },
  ),
);
