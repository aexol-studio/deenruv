import "reflect-metadata";
import { Buffer } from "node:buffer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  Module,
  type INestApplication,
  type MiddlewareConsumer,
} from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import cookieSession from "cookie-session";
import type { Request, Response } from "express";
import {
  AuthGuard,
  Channel,
  ChannelService,
  ConfigService,
  CustomerService,
  CurrencyCode,
  ExceptionLoggerFilter,
  LanguageCode,
  Permission,
  RequestContext,
  RequestContextService,
  SessionService,
  type CachedSession,
} from "@deenruv/core";
import { McpPlugin } from "../../dist/plugin-server/index.js";
import { McpController } from "../../dist/plugin-server/controller.js";
import { McpConnectionService } from "../../dist/plugin-server/connection.service.js";
import { McpBusinessService } from "../../dist/plugin-server/business.service.js";
import { MCP_OPTIONS } from "../../dist/plugin-server/options.js";
import { McpConnection } from "../../dist/plugin-server/entities.js";
import { McpOAuthProvider } from "../../dist/plugin-server/oauth-provider.js";

const tokenMethods = ["cookie", "bearer", ["cookie", "bearer"]] as const;

describe.each(tokenMethods.map((method) => ({ method })))(
  "real Nest AuthGuard with distinct admin/shop cookies: $method",
  ({ method }) => {
    let app: INestApplication;
    let base: string;
    let adminCookie: string;
    let shopCookie: string;
    const scopedToken = `dmcp_${"a".repeat(43)}`;
    const channel = new Channel({
      id: "a",
      code: "a",
      token: "channel-a",
      defaultLanguageCode: LanguageCode.en,
      defaultCurrencyCode: CurrencyCode.PLN,
      availableCurrencyCodes: [CurrencyCode.PLN],
    });
    const makeSession = (
      token: string,
      userId: string,
      permissions: Permission[],
    ): CachedSession => ({
      id: token,
      token,
      expires: new Date("2099-01-01"),
      cacheExpiry: Date.now() + 60000,
      activeChannelId: "a",
      user: {
        id: userId,
        identifier: userId,
        verified: true,
        channelPermissions: [
          { id: "a", code: "a", token: "channel-a", permissions },
        ],
      },
    });
    const sessions = [
      makeSession("admin-session", "admin-user", [Permission.SuperAdmin]),
      makeSession("shop-session", "shop-user", [Permission.ReadCatalog]),
    ];
    const getSession = vi.fn(async (token: string) =>
      sessions.find((session) => session.token === token),
    );
    const list = vi.fn(async (ctx: RequestContext) => [
      { owner: ctx.activeUserId },
    ]);
    const options = { publicUrl: "http://127.0.0.1", allowedChannelIds: ["a"] };
    const cookieOptions = {
      name: { admin: "fixture_admin", shop: "fixture_shop" },
      secret: "test-only-cookie-signing-key",
      secure: false,
      httpOnly: true,
      path: "/",
      sameSite: "lax" as const,
    };
    const supportsCookie = method === "cookie" || Array.isArray(method);
    const supportsBearer = method === "bearer" || Array.isArray(method);

    beforeAll(async () => {
      class GuardFixtureModule {
        configure(consumer: MiddlewareConsumer) {
          // Exercise exactly the plugin's route registration, without importing
          // its full commerce/database module graph.
          McpPlugin.prototype.configure(consumer);
        }
      }
      Module({
        controllers: [McpController],
        providers: [
          {
            provide: ConfigService,
            useValue: {
              authOptions: {
                tokenMethod: Array.isArray(method) ? [...method] : method,
                disableAuth: false,
                cookieOptions,
                authTokenHeaderKey: "deenruv-auth-token",
              },
              apiOptions: { channelTokenKey: "deenruv-token" },
              defaultLanguageCode: LanguageCode.en,
              systemOptions: { errorHandlers: [] },
            },
          },
          {
            provide: ChannelService,
            useValue: { getChannelFromToken: async () => channel },
          },
          {
            provide: SessionService,
            useValue: { getSessionFromToken: getSession },
          },
          {
            provide: CustomerService,
            useValue: { findOneByUserId: async () => undefined },
          },
          RequestContextService,
          { provide: APP_GUARD, useClass: AuthGuard },
          { provide: APP_FILTER, useClass: ExceptionLoggerFilter },
          { provide: MCP_OPTIONS, useValue: options },
          { provide: McpBusinessService, useValue: {} },
          { provide: McpOAuthProvider, useValue: {} },
          {
            provide: McpConnectionService,
            useValue: {
              list,
              channels: async () => ["a"],
              channelLabels: async () => [{ id: "a", name: "a" }],
              recipients: async () => ({ items: [], truncated: false }),
              provision: async (ctx: RequestContext) => ({
                owner: ctx.activeUserId,
              }),
              revoke: async (ctx: RequestContext) => ({
                owner: ctx.activeUserId,
              }),
              activity: async (ctx: RequestContext) => [
                { owner: ctx.activeUserId },
              ],
              authenticate: async (token: string) => {
                if (token !== scopedToken)
                  throw new Error("Invalid scoped token");
                return {
                  connection: Object.assign(new McpConnection(), {
                    id: "connection",
                    channelId: "a",
                    ownerUserId: "admin-user",
                  }),
                  scopes: ["catalog:read"],
                };
              },
              audit: async () => undefined,
            },
          },
        ],
      })(GuardFixtureModule);
      const module = await Test.createTestingModule({
        imports: [GuardFixtureModule],
      }).compile();
      app = module.createNestApplication({ logger: false });
      // Same global shop parser as configureSessionCookies() in core bootstrap.
      app.use(
        cookieSession({ ...cookieOptions, name: cookieOptions.name.shop }),
      );
      for (const [name, token] of [
        [cookieOptions.name.admin, "admin-session"],
        [cookieOptions.name.shop, "shop-session"],
      ]) {
        app.use(
          `/fixture/${name}`,
          cookieSession({ ...cookieOptions, name }),
          (req: Request, res: Response) => {
            req.session = { token };
            res.json({ ok: true });
          },
        );
      }
      // Observe the real global parser outside plugin management routes.
      app.use("/fixture/probe", (req: Request, res: Response) => {
        res.json({ token: req.session?.token ?? null });
      });
      await app.listen(0, "127.0.0.1");
      base = await app.getUrl();
      options.publicUrl = base;
      const mint = async (name: string) => {
        const response = await globalThis.fetch(`${base}/fixture/${name}`);
        return response.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; ");
      };
      adminCookie = await mint(cookieOptions.name.admin);
      shopCookie = await mint(cookieOptions.name.shop);
      expect(adminCookie).toContain("fixture_admin.sig=");
      expect(shopCookie).toContain("fixture_shop.sig=");
    });
    afterAll(async () => {
      await app?.close();
    });

    it("selects the signed admin cookie before the real global guard/context", async () => {
      list.mockClear();
      const response = await globalThis.fetch(`${base}/mcp/connections`, {
        headers: { Cookie: `${shopCookie}; ${adminCookie}` },
      });
      expect(response.status).toBe(supportsCookie ? 200 : 403);
      if (supportsCookie)
        expect((await response.json()).items).toEqual([
          { owner: "admin-user" },
        ]);
      else expect(list).not.toHaveBeenCalled();
    });
    it("denies the shop cookie and tampered/unsigned admin cookies", async () => {
      for (const cookie of [
        shopCookie,
        `${shopCookie}; fixture_admin=${Buffer.from(JSON.stringify({ token: "admin-session" })).toString("base64")}`,
        adminCookie.replace("fixture_admin.sig=", "fixture_admin.sig=tampered"),
      ]) {
        list.mockClear();
        const response = await globalThis.fetch(`${base}/mcp/connections`, {
          headers: { Cookie: cookie },
        });
        expect(response.status).toBe(403);
        expect(list).not.toHaveBeenCalled();
      }
    });
    it("preserves the configured bearer behavior instead of converting headers into cookies", async () => {
      const response = await globalThis.fetch(`${base}/mcp/connections`, {
        headers: { Authorization: "Bearer admin-session", Cookie: shopCookie },
      });
      expect(response.status).toBe(supportsBearer ? 200 : 403);
      if (supportsBearer)
        expect((await response.json()).items).toEqual([
          { owner: "admin-user" },
        ]);
    });
    it("covers create, revoke and activity subroutes before authorization", async () => {
      const headers = {
        Cookie: adminCookie,
        Origin: base,
        "Content-Type": "application/json",
      };
      for (const [path, verb] of [
        ["", "POST"],
        ["/connection/revoke", "POST"],
        ["/connection/activity", "GET"],
      ]) {
        const response = await globalThis.fetch(
          `${base}/mcp/connections${path}`,
          {
            method: verb,
            headers,
            ...(verb === "POST" ? { body: "{}" } : {}),
          },
        );
        expect(response.status).toBe(
          supportsCookie ? (verb === "POST" ? 201 : 200) : 403,
        );
        if (supportsCookie)
          expect(JSON.stringify(await response.json())).toContain("admin-user");
      }
    });
    it("never authorizes management with a scoped MCP bearer", async () => {
      list.mockClear();
      const response = await globalThis.fetch(`${base}/mcp/connections`, {
        headers: { Authorization: `Bearer ${scopedToken}` },
      });
      expect(response.status).toBe(403);
      expect(list).not.toHaveBeenCalled();
    });
    it("keeps the protocol scoped-bearer-only even in cookie-only auth mode", async () => {
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      });
      const headers = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      getSession.mockClear();
      const accepted = await globalThis.fetch(`${base}/mcp`, {
        method: "POST",
        body,
        headers: {
          ...headers,
          Authorization: `Bearer ${scopedToken}`,
          Cookie: `${shopCookie}; ${adminCookie}`,
        },
      });
      expect(accepted.status).toBe(200);
      expect(
        (await accepted.json()).result.tools
          .map((tool: { name: string }) => tool.name)
          .sort(),
      ).toEqual(["catalog_quality", "catalog_search"]);
      expect(getSession.mock.calls[0][0]).toBe(
        supportsCookie ? "shop-session" : scopedToken,
      );
      const rejected = await globalThis.fetch(`${base}/mcp`, {
        method: "POST",
        body,
        headers: { ...headers, Cookie: adminCookie },
      });
      expect(rejected.status).toBe(401);
    });
    it("leaves the global shop session parser unchanged outside management routes", async () => {
      const response = await globalThis.fetch(`${base}/fixture/probe`, {
        headers: { Cookie: `${shopCookie}; ${adminCookie}` },
      });
      expect(await response.json()).toEqual({ token: "shop-session" });
    });
  },
);
