import { describe, expect, it } from 'vitest';

import { getOrderLineImagePreview, type OrderLineImageSource } from './OrderLineImage.logic.js';

const createLine = (overrides: Partial<OrderLineImageSource> = {}): OrderLineImageSource => ({
  featuredAsset: { preview: 'snapshot.jpg' },
  productVariant: {
    featuredAsset: { preview: 'variant.jpg' },
    product: { featuredAsset: { preview: 'product.jpg' } },
  },
  ...overrides,
});

describe('getOrderLineImagePreview', () => {
  it('prefers the historical order-line snapshot', () => {
    expect(getOrderLineImagePreview(createLine())).toBe('snapshot.jpg');
  });

  it('falls back to the current variant asset', () => {
    expect(getOrderLineImagePreview(createLine({ featuredAsset: null }))).toBe('variant.jpg');
  });

  it('falls back to the current product asset', () => {
    expect(
      getOrderLineImagePreview(
        createLine({
          featuredAsset: null,
          productVariant: {
            featuredAsset: null,
            product: { featuredAsset: { preview: 'product.jpg' } },
          },
        }),
      ),
    ).toBe('product.jpg');
  });

  it('uses the placeholder when no asset preview exists', () => {
    expect(
      getOrderLineImagePreview(
        createLine({
          featuredAsset: null,
          productVariant: {
            featuredAsset: null,
            product: { featuredAsset: null },
          },
        }),
      ),
    ).toBe('/placeholder.svg');
  });
});
