import { URL } from "node:url";
import { z } from "zod";

export const MCP_OPTIONS = Symbol("mcp-plugin-options");
export interface McpPluginOptions {
  /** Public server origin, used to reject DNS rebinding. Include the port locally. */
  publicUrl: string;
  /** Explicit deployment allowlist. Each connection is pinned to one of these channels. */
  allowedChannelIds: string[];
  /** Exact origins for the optional admin UI. No wildcards. */
  adminOrigins?: string[];
  /** Opt-in OAuth. Clients are public, use S256, and have exact registered callbacks. */
  oauth?: {
    consentUrl: string;
    clients: { clientId: string; name: string; redirectUris: string[] }[];
  };
}
export function validateOptions(options: McpPluginOptions): McpPluginOptions {
  const parsed = z
    .object({
      publicUrl: z.string().url(),
      allowedChannelIds: z.array(z.string().min(1).max(64)).min(1).max(100),
      adminOrigins: z.array(z.string().url()).max(20).optional(),
      oauth: z
        .object({
          consentUrl: z.string().url(),
          clients: z
            .array(
              z
                .object({
                  clientId: z.string().min(1).max(200),
                  name: z.string().min(1).max(80),
                  redirectUris: z.array(z.string().url()).min(1).max(10),
                })
                .strict(),
            )
            .min(1)
            .max(20),
        })
        .strict()
        .optional(),
    })
    .strict()
    .parse(options);
  for (const value of [parsed.publicUrl, ...(parsed.adminOrigins ?? [])]) {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== "https:" &&
        !(
          url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        ))
    ) {
      throw new Error("MCP requires HTTPS (HTTP is allowed only on loopback)");
    }
    if (url.pathname !== "/")
      throw new Error("Configure origins without paths");
  }
  if (parsed.oauth) {
    const consent = new URL(parsed.oauth.consentUrl);
    const origin = new URL(parsed.publicUrl);
    if (
      consent.protocol !== origin.protocol ||
      consent.hostname !== origin.hostname ||
      consent.username ||
      consent.password ||
      consent.search ||
      consent.hash ||
      ![
        origin.origin,
        ...(parsed.adminOrigins ?? []).map((value) => new URL(value).origin),
      ].includes(consent.origin)
    ) {
      throw new Error(
        "OAuth consent must use a configured same-host admin origin",
      );
    }
    const ids = new Set<string>();
    for (const client of parsed.oauth.clients) {
      if (ids.has(client.clientId)) throw new Error("Duplicate OAuth client");
      ids.add(client.clientId);
      for (const value of client.redirectUris) {
        const redirect = new URL(value);
        if (
          redirect.protocol !== "https:" ||
          redirect.username ||
          redirect.password ||
          redirect.hash
        )
          throw new Error("OAuth callbacks require exact HTTPS URLs");
      }
    }
  }
  return parsed;
}
