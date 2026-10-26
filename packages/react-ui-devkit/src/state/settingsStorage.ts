import { CurrencyCode, LanguageCode } from "@deenruv/admin-types";
import type { PersistStorage } from "zustand/middleware";
import type { ChannelType } from "../selectors/BaseSelectors.js";
import type { Settings } from "./settings.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLanguage = (value: unknown): value is LanguageCode =>
  typeof value === "string" &&
  Object.values(LanguageCode).includes(value as LanguageCode);
const isLanguages = (value: unknown): value is LanguageCode[] =>
  Array.isArray(value) && value.every(isLanguage);
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

function readChannel(value: unknown): ChannelType | undefined {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    typeof value.code !== "string" ||
    !isNonEmptyString(value.token) ||
    !Object.values(CurrencyCode).includes(value.currencyCode as CurrencyCode) ||
    !isLanguage(value.defaultLanguageCode) ||
    !isLanguages(value.availableLanguageCodes)
  ) {
    return undefined;
  }
  return {
    id: value.id,
    code: value.code,
    token: value.token,
    currencyCode: value.currencyCode as CurrencyCode,
    defaultLanguageCode: value.defaultLanguageCode,
    availableLanguageCodes: value.availableLanguageCodes,
  };
}

// Whitelist fields rather than merging untrusted JSON over store actions.
export function sanitizeSettings(value: unknown): Partial<Settings> {
  if (!isRecord(value)) return {};
  const settings: Partial<Settings> = {};
  if (isLanguage(value.language)) settings.language = value.language;
  if (isLanguage(value.translationsLanguage))
    settings.translationsLanguage = value.translationsLanguage;
  if (isLanguages(value.availableLanguages))
    settings.availableLanguages = value.availableLanguages;
  if (
    value.theme === "dark" ||
    value.theme === "light" ||
    value.theme === "system"
  )
    settings.theme = value.theme;
  settings.token =
    isNonEmptyString(value.token) && value.isLoggedIn === true
      ? value.token
      : undefined;
  settings.isLoggedIn =
    value.isLoggedIn === true && settings.token !== undefined;
  settings.selectedChannel = readChannel(value.selectedChannel);
  return settings;
}

export const settingsStorage: PersistStorage<Partial<Settings>> = {
  getItem: (name) => {
    let raw: string | null;
    try {
      raw = localStorage.getItem(name);
    } catch {
      return null;
    }
    if (raw === null) return null;
    try {
      const envelope: unknown = JSON.parse(raw);
      if (
        !isRecord(envelope) ||
        !isRecord(envelope.state) ||
        (envelope.version !== undefined &&
          (typeof envelope.version !== "number" ||
            !Number.isInteger(envelope.version) ||
            envelope.version < 0))
      )
        return null;
      return {
        state: sanitizeSettings(envelope.state),
        version: envelope.version as number | undefined,
      };
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    let raw: string | undefined;
    try {
      raw = JSON.stringify(value);
    } catch {
      return;
    }
    if (raw === undefined) return;
    try {
      localStorage.setItem(name, raw);
    } catch {
      // On logout, also attempt deletion to avoid retaining a stale session.
      if (value.state.isLoggedIn === false && value.state.token === undefined) {
        settingsStorage.removeItem(name);
      }
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name);
    } catch {
      // Browser storage may be denied; runtime logout must still complete.
    }
  },
};
