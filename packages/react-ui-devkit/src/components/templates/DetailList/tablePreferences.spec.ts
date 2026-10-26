import { describe, expect, it } from "vitest";
import { isColumnOrder, isColumnVisibility } from "./tablePreferences.js";

describe("table preference shapes", () => {
  it("accepts empty and populated string arrays, not other JSON shapes", () => {
    expect(isColumnOrder([])).toBe(true);
    expect(isColumnOrder(["id", "customFields.color"])).toBe(true);
    for (const invalid of [null, {}, false, "id", ["id", null], [1]]) {
      expect(isColumnOrder(invalid)).toBe(false);
    }
  });
  it("accepts only non-null, non-array boolean records", () => {
    expect(isColumnVisibility({})).toBe(true);
    expect(isColumnVisibility({ id: false, name: true })).toBe(true);
    for (const invalid of [
      null,
      [],
      [true],
      false,
      "id",
      { id: 0 },
      { id: null },
    ]) {
      expect(isColumnVisibility(invalid)).toBe(false);
    }
  });
});
