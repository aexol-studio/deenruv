import { describe, expect, it } from "vitest";

import { OrderDetailSelector } from "./OrderDetailSelector.js";

describe("OrderDetailSelector", () => {
  it("selects the historical featured asset snapshot for each order line", () => {
    const lineSelector = OrderDetailSelector.lines as Record<string, unknown>;

    expect(lineSelector.featuredAsset).toEqual({ id: true, preview: true });
  });
});
