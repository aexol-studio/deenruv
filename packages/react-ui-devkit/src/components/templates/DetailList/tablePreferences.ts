export const isColumnOrder = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((column) => typeof column === "string");

export const isColumnVisibility = (
  value: unknown,
): value is Record<string, boolean> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((visible) => typeof visible === "boolean");
