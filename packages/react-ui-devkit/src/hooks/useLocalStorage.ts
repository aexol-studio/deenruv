import { getLocalStorageVersion } from "../consts/localStorageVersion.js";
import {
  Dispatch,
  SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

function readValue<T>(
  key: string,
  fallback: T,
  validate?: (value: unknown) => value is T,
): T {
  let stored: string | null;
  try {
    stored = localStorage.getItem(key);
  } catch {
    return fallback;
  }
  if (stored === null) return fallback;
  try {
    const value: unknown = JSON.parse(stored);
    return !validate || validate(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

export function useLocalStorage<T>(
  _key: string,
  defaultValue: T,
  validate?: (value: unknown) => value is T,
): [state: T, setLocalStorageValue: Dispatch<SetStateAction<T>>] {
  const key = getLocalStorageVersion(_key);
  const options = useRef({ defaultValue, validate });
  options.current = { defaultValue, validate };
  const [entry, setEntry] = useState(() => ({
    key,
    value: readValue(key, defaultValue, validate),
  }));

  // Reset during render so neither consumers nor effects see the previous key's value.
  let current = entry;
  if (entry.key !== key) {
    current = { key, value: readValue(key, defaultValue, validate) };
    setEntry(current);
  }

  const setLocalStorageValue = useCallback<Dispatch<SetStateAction<T>>>(
    (update) =>
      setEntry((previous) => {
        const value =
          previous.key === key
            ? previous.value
            : readValue(
                key,
                options.current.defaultValue,
                options.current.validate,
              );
        return {
          key,
          value:
            typeof update === "function"
              ? (update as (previous: T) => T)(value)
              : update,
        };
      }),
    [key],
  );

  useEffect(() => {
    if (entry.key !== key) return;
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(entry.value);
    } catch {
      return;
    }
    if (serialized === undefined) return;
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // Persistence is best effort; the in-memory state remains authoritative.
    }
  }, [entry, key]);

  return [current.value, setLocalStorageValue];
}
