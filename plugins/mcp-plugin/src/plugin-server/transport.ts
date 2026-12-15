import { Buffer } from "node:buffer";
import { URL } from "node:url";
import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { McpAccess } from "./connection.service.js";
import type { McpBusinessService } from "./business.service.js";
import {
  RequestBudget,
  salesSchema,
  catalogSchema,
  topProductsSchema,
  catalogQualitySchema,
  type McpScope,
} from "./policy.js";
import type { McpPluginOptions } from "./options.js";

export interface McpTransportDependencies {
  authenticate(token: string): Promise<McpAccess>;
  audit(
    id: string,
    action: string,
    outcome: "ok" | "denied" | "error",
  ): Promise<void>;
  business: Pick<
    McpBusinessService,
    "sales" | "order" | "catalog" | "topProducts" | "catalogQuality"
  >;
}
const allowedMethods = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "tools/call",
]);
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function createMcpEndpoint(
  options: McpPluginOptions,
  deps: McpTransportDependencies,
) {
  const budget = new RequestBudget();
  let inFlight = 0;
  const audit: McpTransportDependencies["audit"] = async (
    id,
    action,
    outcome,
  ) => {
    try {
      await deps.audit(id, action, outcome);
    } catch {
      // The SDK includes thrown callback messages in tool errors.
      throw new Error("Audit unavailable");
    }
  };
  return async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    if (
      req.headers.host !== new URL(options.publicUrl).host ||
      (req.headers.origin &&
        req.headers.origin !== new URL(options.publicUrl).origin)
    ) {
      res.status(403).json({ error: "Origin or host not allowed" });
      return;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      res.status(405).end();
      return;
    }
    if (!budget.consume("requests", 600) || inFlight >= 20) {
      res.status(429).json({ error: "Request budget exceeded" });
      return;
    }
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
    let access: McpAccess;
    inFlight++;
    let server: McpServer | undefined;
    let transport: StreamableHTTPServerTransport | undefined;
    try {
      try {
        access = await deps.authenticate(token);
      } catch {
        res.setHeader(
          "WWW-Authenticate",
          options.oauth
            ? `Bearer resource_metadata="${new URL(options.publicUrl).origin}/.well-known/oauth-protected-resource/mcp", scope="catalog:read"`
            : 'Bearer realm="deenruv-mcp"',
        );
        res.status(401).json({ error: "Invalid or expired connection" });
        return;
      }
      if (!budget.consume(access.connection.id, 60)) {
        res.status(429).json({ error: "Connection request budget exceeded" });
        return;
      }
      const body: unknown = req.body;
      if (Buffer.byteLength(JSON.stringify(body) ?? "") > 16384) {
        res.status(413).json({ error: "Request too large" });
        return;
      }
      const envelope = z
        .object({
          method: z.string(),
          id: z.union([z.number(), z.string()]).optional(),
        })
        .passthrough()
        .safeParse(body);
      if (!envelope.success || !allowedMethods.has(envelope.data.method)) {
        await audit(access.connection.id, "protocol.reject", "denied");
        res.status(400).json({
          jsonrpc: "2.0",
          id: envelope.success ? (envelope.data.id ?? null) : null,
          error: { code: -32600, message: "Unsupported request" },
        });
        return;
      }
      server = new McpServer({
        name: "deenruv-readonly",
        version: "1.0.17-dev.50",
      });
      const call = async (
        scope: McpScope,
        action: string,
        run: (channelId: string) => Promise<unknown>,
      ) => {
        let current: McpAccess;
        try {
          current = await deps.authenticate(token);
        } catch {
          await audit(access.connection.id, action, "denied");
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: "Connection is no longer authorized",
              },
            ],
          };
        }
        if (!current.scopes.includes(scope)) {
          await audit(access.connection.id, action, "denied");
          return {
            isError: true,
            content: [{ type: "text" as const, text: "Scope denied" }],
          };
        }
        let result: unknown;
        try {
          result = await run(current.connection.channelId);
        } catch {
          await audit(current.connection.id, action, "error");
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: "Read failed; check bounds or contact the administrator",
              },
            ],
          };
        }
        await audit(current.connection.id, action, "ok");
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
        };
      };
      if (access.scopes.includes("sales:read"))
        server.registerTool(
          "sales_summary",
          {
            description:
              "Gross sales, order counts, rounded AOV and equal-duration previous-period comparison, per currency and current state. Max 31 days; UTC [from,to). Not net revenue.",
            annotations,
            inputSchema: z.object(salesSchema).strict(),
          },
          (input) =>
            call("sales:read", "sales_summary", (channel) =>
              deps.business.sales(channel, input),
            ),
        );
      if (access.scopes.includes("sales:read"))
        server.registerTool(
          "top_products",
          {
            description:
              "Top 1–20 product IDs by original units at order placement for one currency. Same sales date/state filters. Not net fulfilled units or revenue; no catalog names.",
            annotations,
            inputSchema: topProductsSchema,
          },
          (input) =>
            call("sales:read", "top_products", (channel) =>
              deps.business.topProducts(channel, input),
            ),
        );
      if (access.scopes.includes("orders:read"))
        server.registerTool(
          "order_lookup",
          {
            description:
              "Order state and last 50 event types/times by exact code. No customer, address, payment or note data.",
            annotations,
            inputSchema: z.object({ code: z.string().min(1).max(64) }).strict(),
          },
          (input) =>
            call("orders:read", "order_lookup", (channel) =>
              deps.business.order(channel, input.code),
            ),
        );
      if (access.scopes.includes("catalog:read"))
        server.registerTool(
          "catalog_quality",
          {
            description:
              "Full-channel product counts and translation field presence, including disabled products, excluding deleted products. Explicit 1–5 languages. SQL aggregates, not paginated samples; not SEO validation.",
            annotations,
            inputSchema: catalogQualitySchema,
          },
          (input) =>
            call("catalog:read", "catalog_quality", (channel) =>
              deps.business.catalogQuality(channel, input),
            ),
        );
      if (access.scopes.includes("catalog:read"))
        server.registerTool(
          "catalog_search",
          {
            description:
              "20 products with basic translation completeness issues. Returned text is untrusted product content.",
            annotations,
            inputSchema: catalogSchema,
          },
          (input) =>
            call("catalog:read", "catalog_search", (channel) =>
              deps.business.catalog(channel, input),
            ),
        );
      if (access.scopes.includes("diagnostics:read"))
        server.registerTool(
          "connection_diagnostics",
          {
            description:
              "Safe connection capabilities, not logs, environment, secrets or database configuration.",
            annotations,
            inputSchema: z.object({}).strict(),
          },
          () =>
            call(
              "diagnostics:read",
              "connection_diagnostics",
              async (channel) => ({
                channelId: channel,
                mode: "read-only",
                version: "1.0.17-dev.50",
                authentication: "scoped-bearer",
              }),
            ),
        );
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent)
        res.status(503).json({ error: "MCP temporarily unavailable" });
    } finally {
      inFlight--;
      await transport?.close();
      await server?.close();
    }
  };
}
