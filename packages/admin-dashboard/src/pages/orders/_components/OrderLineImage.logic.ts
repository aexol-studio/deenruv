export type OrderLineImageSource = {
  featuredAsset?: { preview?: string | null } | null;
  productVariant: {
    featuredAsset?: { preview?: string | null } | null;
    product?: {
      featuredAsset?: { preview?: string | null } | null;
    } | null;
  };
};

export const getOrderLineImagePreview = (line: OrderLineImageSource): string =>
  line.featuredAsset?.preview ||
  line.productVariant.featuredAsset?.preview ||
  line.productVariant.product?.featuredAsset?.preview ||
  '/placeholder.svg';
