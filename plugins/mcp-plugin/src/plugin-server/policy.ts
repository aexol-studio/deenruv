import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

export const scopes = [
  "sales:read",
  "orders:read",
  "catalog:read",
  "diagnostics:read",
] as const;
export type McpScope = (typeof scopes)[number];
export const requiredPermissions: Record<McpScope, string> = {
  "sales:read": "ReadOrder",
  "orders:read": "ReadOrder",
  "catalog:read": "ReadCatalog",
  "diagnostics:read": "SuperAdmin",
};
export const provisionSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    channelId: z.string().min(1).max(64),
    scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
    expiresInDays: z.number().int().min(1).max(90),
    ownerUserId: z.string().min(1).max(64).optional(),
  })
  .strict();
export const catalogSchema = z
  .object({
    query: z.string().trim().max(100).default(""),
    offset: z.number().int().min(0).max(10000).default(0),
    language: z
      .string()
      .regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/)
      .optional(),
    enabled: z.boolean().optional(),
    completeness: z.enum(["complete", "incomplete"]).optional(),
  })
  .strict();
export type CatalogInput = z.infer<typeof catalogSchema>;
export const salesSchema = {
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
};
export const topProductsSchema = z
  .object({
    ...salesSchema,
    currency: z.string().regex(/^[A-Z]{3}$/),
    limit: z.number().int().min(1).max(20).default(10),
  })
  .strict();
export const catalogQualitySchema = z
  .object({
    languages: z
      .array(z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/))
      .min(1)
      .max(5),
  })
  .strict();
export function salesRange(input: { from: string; to: string }) {
  const { from, to } = z.object(salesSchema).strict().parse(input);
  const start = new Date(from);
  const end = new Date(to);
  if (end <= start || end.getTime() - start.getTime() > 31 * 86400000) {
    throw new Error("Range must be positive and at most 31 days");
  }
  return { start, end };
}
export function tokenDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
export function newToken() {
  const token = `dmcp_${randomBytes(32).toString("base64url")}`;
  return { token, digest: tokenDigest(token) };
}
export interface OwnerAccess {
  active: boolean;
  roles: { permissions: readonly string[]; channelIds: readonly string[] }[];
}
export function effectiveScopes(
  connection: {
    scopes: McpScope[];
    channelId: string;
    expiresAt: Date;
    revokedAt: Date | null;
  },
  owner: OwnerAccess,
  allowedChannelIds: readonly string[],
  now = new Date(),
): McpScope[] {
  if (
    !owner.active ||
    connection.revokedAt ||
    connection.expiresAt <= now ||
    !allowedChannelIds.includes(connection.channelId)
  )
    return [];
  const permissions = owner.roles
    .filter((role) => role.channelIds.includes(connection.channelId))
    .flatMap((role) => [...role.permissions]);
  return connection.scopes.filter(
    (scope) =>
      permissions.includes("SuperAdmin") ||
      permissions.includes(requiredPermissions[scope]),
  );
}

/** Fixed-size per-process limiter; unknown bearer values never allocate entries. */
export class RequestBudget {
  private readonly windows = new Map<
    string,
    { until: number; count: number }
  >();
  consume(key: string, limit: number, now = Date.now()) {
    for (const [id, entry] of this.windows)
      if (entry.until <= now) this.windows.delete(id);
    const entry = this.windows.get(key) ?? { until: now + 60000, count: 0 };
    if (!this.windows.has(key) && this.windows.size >= 10000) return false;
    this.windows.set(key, entry);
    return ++entry.count <= limit;
  }
}
