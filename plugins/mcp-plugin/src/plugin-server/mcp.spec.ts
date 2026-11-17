import "reflect-metadata";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createHash } from "node:crypto";
import { URL, URLSearchParams } from "node:url";
import express from "express";
import { once } from "node:events";
import type { Server } from "node:http";
import { request } from "node:http";
import { OrderType } from "@deenruv/common/lib/generated-types";
import { DataSource, EntitySchema, IsNull } from "typeorm";
import {
  Administrator,
  Permission,
  CurrencyCode,
  LanguageCode,
  Channel,
  Order,
  OrderLine,
  ProductVariant,
  Product,
  ProductTranslation,
  RequestContext,
  Role,
  User,
} from "@deenruv/core";
import {
  McpActivity,
  McpConnection,
  McpOAuthRequest,
  McpOAuthToken,
} from "../../dist/plugin-server/entities.js";
import { AddMcpOAuth1794820001000 } from "../../dist/plugin-server/oauth-migration.js";
import { McpOAuthProvider } from "../../dist/plugin-server/oauth-provider.js";
import { McpOAuthController } from "../../dist/plugin-server/oauth-controller.js";
import { CreateMcpTables1794820000000 } from "../../dist/plugin-server/migration.js";
import { McpConnectionService } from "../../dist/plugin-server/connection.service.js";
import { McpBusinessService } from "../../dist/plugin-server/business.service.js";
import { createMcpEndpoint } from "../../dist/plugin-server/transport.js";
import { tokenDigest } from "../../dist/plugin-server/policy.js";

// Minimal core schemas exercise the production ORM queries without bootstrapping a store.
const coreSchemas = [
  new EntitySchema<Channel>({
    name: "Channel",
    target: Channel,
    columns: {
      id: { type: String, primary: true },
      token: { type: String },
      code: { type: String },
    },
  }),
  new EntitySchema<Role>({
    name: "Role",
    target: Role,
    columns: {
      id: { type: String, primary: true },
      permissions: { type: "simple-array" },
    },
    relations: {
      channels: { type: "many-to-many", target: "Channel", joinTable: true },
    },
  }),
  new EntitySchema<User>({
    name: "User",
    target: User,
    columns: {
      id: { type: String, primary: true },
      deletedAt: { type: Date, nullable: true },
      verified: { type: Boolean },
    },
    relations: {
      roles: { type: "many-to-many", target: "Role", joinTable: true },
    },
  }),
  new EntitySchema<Administrator>({
    name: "Administrator",
    target: Administrator,
    columns: {
      id: { type: String, primary: true },
      deletedAt: { type: Date, nullable: true },
    },
    relations: {
      user: { type: "one-to-one", target: "User", joinColumn: true },
    },
  }),
  new EntitySchema<Order>({
    name: "Order",
    target: Order,
    columns: {
      id: { type: String, primary: true },
      code: { type: String },
      state: { type: String },
      currencyCode: { type: String },
      orderPlacedAt: { type: Date },
      active: { type: Boolean },
      type: { type: String },
      subTotalWithTax: { type: Number },
      shippingWithTax: { type: Number },
    },
    relations: {
      channels: { type: "many-to-many", target: "Channel", joinTable: true },
    },
  }),
  new EntitySchema<ProductVariant>({
    name: "ProductVariant",
    target: ProductVariant,
    columns: {
      id: { type: String, primary: true },
      productId: { type: String },
      deletedAt: { type: Date, nullable: true, deleteDate: true },
    },
  }),
  new EntitySchema<OrderLine>({
    name: "OrderLine",
    target: OrderLine,
    columns: {
      id: { type: String, primary: true },
      quantity: { type: Number },
      orderPlacedQuantity: { type: Number },
    },
    relations: {
      order: { type: "many-to-one", target: "Order", joinColumn: true },
      productVariant: {
        type: "many-to-one",
        target: "ProductVariant",
        joinColumn: true,
      },
    },
  }),
  new EntitySchema({
    name: "OrderHistoryEntry",
    columns: {
      id: { type: String, primary: true },
      createdAt: { type: Date },
      type: { type: String },
      orderId: { type: String },
      data: { type: "simple-json" },
    },
  }),
  new EntitySchema<Product>({
    name: "Product",
    target: Product,
    columns: {
      id: { type: String, primary: true },
      deletedAt: { type: Date, nullable: true },
      enabled: { type: Boolean },
    },
    relations: {
      channels: { type: "many-to-many", target: "Channel", joinTable: true },
      translations: {
        type: "one-to-many",
        target: "ProductTranslation",
        inverseSide: "base",
      },
    },
  }),
  new EntitySchema<ProductTranslation>({
    name: "ProductTranslation",
    target: ProductTranslation,
    columns: {
      id: { type: String, primary: true },
      languageCode: { type: String },
      name: { type: String },
      slug: { type: String },
      description: { type: String },
    },
    relations: {
      base: { type: "many-to-one", target: "Product", joinColumn: true },
    },
  }),
];

describe("migrated disposable database and real Streamable HTTP SDK", () => {
  let ds: DataSource;
  let service: McpConnectionService;
  let business: McpBusinessService;
  let http: Server;
  let base: string;
  let token: string;
  let connectionId: string;
  let oauth: McpOAuthProvider;
  const channel = new Channel({ id: "a", token: "channel-a" });
  const ctx = new RequestContext({
    apiType: "admin",
    channel,
    isAuthorized: true,
    authorizedAsOwnerOnly: false,
    session: {
      id: "s",
      token: "session",
      expires: new Date("2099-01-01"),
      cacheExpiry: 1,
      user: {
        id: "owner",
        identifier: "admin",
        verified: true,
        channelPermissions: [],
      },
    },
  });
  const rpc = async (
    method: string,
    params?: unknown,
    bearer = token,
    headers: Record<string, string> = {},
  ) => {
    const response = await globalThis.fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        ...(params === undefined ? {} : { params }),
      }),
    });
    return { status: response.status, body: await response.json() };
  };
  beforeAll(async () => {
    ds = new DataSource({
      type: "sqljs",
      entities: [
        ...coreSchemas,
        McpConnection,
        McpActivity,
        McpOAuthRequest,
        McpOAuthToken,
      ],
      migrations: [CreateMcpTables1794820000000, AddMcpOAuth1794820001000],
      synchronize: false,
    });
    await ds.initialize();
    expect(await ds.runMigrations()).toHaveLength(2);
    // Explicitly create ONLY disposable in-memory fixture tables after the plugin migration.
    await ds.synchronize();
    await ds.getRepository(Channel).save([
      { id: "a", token: "channel-a", code: "Main store" },
      { id: "b", token: "channel-b", code: "Private store" },
    ]);
    await ds.getRepository(Role).save({
      id: "role",
      permissions: [Permission.SuperAdmin],
      channels: [{ id: "a" }],
    });
    await ds.getRepository(User).save({
      id: "owner",
      verified: true,
      deletedAt: null,
      roles: [{ id: "role" }],
    });
    await ds
      .getRepository(Administrator)
      .save({ id: "admin", deletedAt: null, user: { id: "owner" } });
    for (let index = 0; index < 125; index++)
      await ds.getRepository(Order).save({
        id: `o${index}`,
        code: `ORDER-${index}`,
        state: "PaymentSettled",
        currencyCode: CurrencyCode.PLN,
        orderPlacedAt: new Date("2026-01-03T00:00:00Z"),
        active: false,
        type: OrderType.Regular,
        subTotalWithTax: 1000,
        shippingWithTax: 100,
        channels: [{ id: "a" }],
      });
    await ds.getRepository(Order).save([
      {
        id: "foreign",
        code: "FOREIGN",
        state: "PaymentSettled",
        currencyCode: CurrencyCode.PLN,
        orderPlacedAt: new Date("2026-01-03"),
        active: false,
        type: OrderType.Regular,
        subTotalWithTax: 999999,
        shippingWithTax: 0,
        channels: [{ id: "b" }],
      },
      {
        id: "eur",
        code: "EUR",
        state: "Shipped",
        currencyCode: CurrencyCode.EUR,
        orderPlacedAt: new Date("2026-01-03"),
        active: false,
        type: OrderType.Regular,
        subTotalWithTax: 500,
        shippingWithTax: 0,
        channels: [{ id: "a" }],
      },
      {
        id: "cancelled",
        code: "CANCELLED",
        state: "Cancelled",
        currencyCode: CurrencyCode.PLN,
        orderPlacedAt: new Date("2026-01-03"),
        active: false,
        type: OrderType.Regular,
        subTotalWithTax: 999999,
        shippingWithTax: 0,
        channels: [{ id: "a" }],
      },
    ]);
    await ds.getRepository("OrderHistoryEntry").save({
      id: "h",
      orderId: "o0",
      createdAt: new Date(),
      type: "ORDER_NOTE",
      data: { note: "SECRET CUSTOMER NOTE" },
    });
    await ds.getRepository(Product).save([
      { id: "p", enabled: true, deletedAt: null, channels: [{ id: "a" }] },
      {
        id: "foreign",
        enabled: true,
        deletedAt: null,
        channels: [{ id: "b" }],
      },
    ]);
    await ds.getRepository(ProductTranslation).save([
      {
        id: "t",
        base: { id: "p" },
        languageCode: LanguageCode.en,
        name: "Apple",
        slug: "apple",
        description: "",
      },
      {
        id: "f",
        base: { id: "foreign" },
        languageCode: LanguageCode.en,
        name: "Apple foreign",
        slug: "foreign",
        description: "private",
      },
    ]);
    const app = express();
    app.use(express.json({ limit: "16kb" }));
    http = app.listen(0, "127.0.0.1");
    await once(http, "listening");
    const address = http.address();
    if (!address || typeof address === "string") throw new Error("No listener");
    base = `http://127.0.0.1:${address.port}`;
    const options = {
      publicUrl: base,
      allowedChannelIds: ["a"],
      oauth: {
        consentUrl: `${base}/panel/consent`,
        clients: [
          {
            clientId: "chatgpt-fixture",
            name: "ChatGPT fixture",
            redirectUris: [
              "https://chatgpt.com/connector/oauth/fixture",
              "http://127.0.0.1:19876/callback?registered=1",
              "http://[::1]:19876/callback?registered=1",
            ],
          },
        ],
      },
    };
    service = new McpConnectionService({ rawConnection: ds }, options);
    oauth = new McpOAuthProvider({ rawConnection: ds }, service, options);
    const controller = new McpOAuthController(oauth, options);
    app.get("/.well-known/oauth-protected-resource/mcp", (req, res) =>
      controller.resource(req, res),
    );
    app.get("/.well-known/oauth-authorization-server", (req, res) =>
      controller.metadata(req, res),
    );
    app.all(
      "/mcp/oauth/authorize",
      (req, res) => void controller.authorization(req, res),
    );
    app.all(
      "/mcp/oauth/token",
      (req, res) => void controller.exchange(req, res),
    );
    app.all(
      "/mcp/oauth/revoke",
      (req, res) => void controller.revocation(req, res),
    );
    app.get(
      "/mcp/oauth/requests/:handle",
      (req, res, next) =>
        void controller.consent(ctx, req.params.handle, req, res).catch(next),
    );
    app.post(
      "/mcp/oauth/requests/:handle",
      (req, res, next) =>
        void controller
          .decision(ctx, req.params.handle, req.body, req, res)
          .catch(next),
    );
    app.use(
      (
        error: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        void _next;
        res.status(403).json({ error: "Denied" });
      },
    );
    business = new McpBusinessService({ rawConnection: ds });
    app.all(
      "/mcp",
      createMcpEndpoint(options, {
        authenticate: (value) =>
          value.startsWith("dmoa_")
            ? oauth.authenticate(value)
            : service.authenticate(value),
        audit: (id, action, outcome) => service.audit(id, action, outcome),
        business,
      }),
    );
    app.all(
      "/audit-failure",
      createMcpEndpoint(options, {
        authenticate: (value) => service.authenticate(value),
        audit: async () => {
          throw new Error("SECRET DATABASE INTERNALS");
        },
        business,
      }),
    );
  }, 30000);
  beforeEach(async () => {
    vi.restoreAllMocks();
    await ds.getRepository(McpOAuthRequest).clear();
    await ds.getRepository(McpOAuthToken).clear();
    await ds.getRepository(McpConnection).clear();
    await ds.getRepository(McpActivity).clear();
    await ds.getRepository(User).update("owner", { deletedAt: null });
    await ds
      .getRepository(Role)
      .update("role", { permissions: [Permission.SuperAdmin] });
    const provisioned = await service.provision(ctx, {
      name: "test",
      channelId: "a",
      scopes: ["sales:read", "orders:read", "catalog:read"],
      expiresInDays: 30,
    });
    token = provisioned.token;
    connectionId = provisioned.connection.id;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => http?.close(() => resolve()));
    await ds?.destroy();
  });
  it("persists a hash only and lists no hash or bearer", async () => {
    const row = await ds
      .getRepository(McpConnection)
      .findOneByOrFail({ id: connectionId });
    expect(row.tokenHash).toBe(tokenDigest(token));
    const listed = JSON.stringify(await service.list(ctx, 0));
    expect(listed).not.toContain(row.tokenHash);
    expect(listed).not.toContain(token);
  });
  it("initializes and lists only read-only tools over actual HTTP", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("deenruv-readonly");
    const listed = await rpc("tools/list");
    expect(
      listed.body.result.tools
        .map((tool: { name: string }) => tool.name)
        .sort(),
    ).toEqual([
      "catalog_quality",
      "catalog_search",
      "order_lookup",
      "sales_summary",
      "top_products",
    ]);
    expect(
      listed.body.result.tools.every(
        (tool: { annotations: { readOnlyHint: boolean } }) =>
          tool.annotations.readOnlyHint,
      ),
    ).toBe(true);
  });
  it("aggregates the FULL range, separates currencies, excludes other channels/cancelled orders", async () => {
    const result = await rpc("tools/call", {
      name: "sales_summary",
      arguments: { from: "2026-01-01T00:00:00Z", to: "2026-01-10T00:00:00Z" },
    });
    expect(result.status).toBe(200);
    const sales = JSON.parse(result.body.result.content[0].text);
    expect(sales.truncated).toBe(false);
    expect(sales.groups).toEqual([
      { currency: "EUR", state: "Shipped", orders: 1, grossMinorUnits: 500 },
      {
        currency: "PLN",
        state: "PaymentSettled",
        orders: 125,
        grossMinorUnits: 137500,
      },
    ]);
    expect(sales.summary).toMatchObject([
      {
        currency: "EUR",
        orders: 1,
        grossMinorUnits: 500,
        averageOrderValueMinorUnits: 500,
        previous: { orders: 0 },
        changePercent: { orders: null, gross: null },
      },
      {
        currency: "PLN",
        orders: 125,
        grossMinorUnits: 137500,
        averageOrderValueMinorUnits: 1100,
      },
    ]);
    expect(sales.comparison).toMatchObject({
      from: "2025-12-23T00:00:00.000Z",
      toExclusive: "2026-01-01T00:00:00.000Z",
    });
  });
  it("compares equal periods per currency, handles empty periods and rejects unsafe date ranges", async () => {
    const range = { from: "2026-01-10T00:00:00Z", to: "2026-01-19T00:00:00Z" };
    const result = await business.sales("a", range);
    expect(result.noOrders).toBe(true);
    expect(result.summary).toMatchObject([
      {
        currency: "EUR",
        orders: 0,
        grossMinorUnits: 0,
        averageOrderValueMinorUnits: null,
        changePercent: { orders: -100, gross: -100, averageOrderValue: null },
      },
      { currency: "PLN", orders: 0, changePercent: { orders: -100 } },
    ]);
    expect(
      (
        await business.sales("b", {
          from: "2025-01-01T00:00:00Z",
          to: "2025-01-02T00:00:00Z",
        })
      ).summary,
    ).toEqual([]);
    await expect(
      business.sales("a", { from: range.to, to: range.from }),
    ).rejects.toThrow();
    await expect(
      business.sales("a", { from: range.from, to: "2026-03-01T00:00:00Z" }),
    ).rejects.toThrow();
    await ds.getRepository(Order).save({
      id: "previous-period",
      code: "PREVIOUS",
      state: "PaymentSettled",
      currencyCode: CurrencyCode.PLN,
      orderPlacedAt: new Date("2026-01-02T00:00:00Z"),
      active: false,
      type: OrderType.Regular,
      subTotalWithTax: 2100,
      shippingWithTax: 100,
      channels: [{ id: "a" }],
    });
    try {
      const compared = await business.sales("a", {
        from: "2026-01-03T00:00:00Z",
        to: "2026-01-04T00:00:00Z",
      });
      expect(
        compared.summary.find((row) => row.currency === "PLN"),
      ).toMatchObject({
        orders: 125,
        grossMinorUnits: 137500,
        averageOrderValueMinorUnits: 1100,
        previous: {
          orders: 1,
          grossMinorUnits: 2200,
          averageOrderValueMinorUnits: 2200,
        },
        changePercent: { orders: 12400, gross: 6150, averageOrderValue: -50 },
      });
    } finally {
      await ds.getRepository(Order).delete("previous-period");
    }
  });
  it("ranks original placed units by product with currency/channel/state filters and bounded HTTP input", async () => {
    await ds.getRepository(ProductVariant).save([
      { id: "v1", productId: "p", deletedAt: new Date() },
      { id: "v2", productId: "p" },
      { id: "v3", productId: "other" },
    ]);
    await ds.getRepository(OrderLine).save([
      {
        id: "l1",
        order: { id: "o0" },
        productVariant: { id: "v1" },
        quantity: 1,
        orderPlacedQuantity: 7,
      },
      {
        id: "l2",
        order: { id: "o0" },
        productVariant: { id: "v2" },
        quantity: 2,
        orderPlacedQuantity: 2,
      },
      {
        id: "l3",
        order: { id: "o1" },
        productVariant: { id: "v3" },
        quantity: 3,
        orderPlacedQuantity: 3,
      },
      {
        id: "lf",
        order: { id: "foreign" },
        productVariant: { id: "v3" },
        quantity: 999,
        orderPlacedQuantity: 999,
      },
      {
        id: "lc",
        order: { id: "cancelled" },
        productVariant: { id: "v3" },
        quantity: 999,
        orderPlacedQuantity: 999,
      },
      {
        id: "le",
        order: { id: "eur" },
        productVariant: { id: "v3" },
        quantity: 20,
        orderPlacedQuantity: 20,
      },
    ]);
    try {
      const input = {
        from: "2026-01-01T00:00:00Z",
        to: "2026-01-10T00:00:00Z",
        currency: "PLN",
        limit: 1,
      };
      const response = await rpc("tools/call", {
        name: "top_products",
        arguments: input,
      });
      expect(response.body.result.isError).not.toBe(true);
      const result = JSON.parse(response.body.result.content[0].text);
      expect(result.items).toEqual([
        { productId: "p", orderedUnits: 9, orders: 1 },
      ]);
      expect(result.hasMore).toBe(true);
      expect(
        (await business.topProducts("a", { ...input, currency: "EUR" })).items,
      ).toEqual([{ productId: "other", orderedUnits: 20, orders: 1 }]);
      expect(
        (await business.topProducts("a", { ...input, currency: "USD" })).items,
      ).toEqual([]);
      expect(
        (
          await rpc("tools/call", {
            name: "top_products",
            arguments: { ...input, limit: 21 },
          })
        ).body.result.isError,
      ).toBe(true);
      expect(JSON.stringify(result)).not.toMatch(
        /SECRET|customer|address|Apple/,
      );
    } finally {
      await ds.getRepository(OrderLine).clear();
      await ds.getRepository(ProductVariant).clear();
    }
  });
  it("aggregates the entire catalog with disabled/deleted/foreign products and duplicate translations", async () => {
    const products = Array.from({ length: 25 }, (_, index) => ({
      id: `quality-${index}`,
      enabled: index % 2 === 0,
      deletedAt: null,
      channels: [{ id: "a" }],
    }));
    await ds.getRepository(Product).save([
      ...products,
      {
        id: "quality-deleted",
        enabled: true,
        deletedAt: new Date(),
        channels: [{ id: "a" }],
      },
    ]);
    await ds.getRepository(ProductTranslation).save([
      {
        id: "quality-t1",
        base: { id: "quality-0" },
        languageCode: LanguageCode.en,
        name: "Valid",
        slug: "valid",
        description: "<p></p>",
      },
      {
        id: "quality-t2",
        base: { id: "quality-0" },
        languageCode: LanguageCode.en,
        name: " ",
        slug: "valid",
        description: "<p></p>",
      },
    ]);
    try {
      const response = await rpc("tools/call", {
        name: "catalog_quality",
        arguments: { languages: ["en", "pl"] },
      });
      expect(response.body.result.isError).not.toBe(true);
      const result = JSON.parse(response.body.result.content[0].text);
      expect(result).toMatchObject({
        total: 26,
        enabled: 14,
        disabled: 12,
        truncated: false,
        translations: [
          {
            language: "en",
            missingTranslation: 24,
            missingName: 25,
            missingSlug: 24,
            missingDescription: 25,
            incomplete: 26,
            complete: 0,
          },
          { language: "pl", missingTranslation: 26, incomplete: 26 },
        ],
      });
      expect(
        (await business.catalogQuality("b", { languages: ["en"] })).total,
      ).toBe(1);
      expect(
        (await business.catalogQuality("missing", { languages: ["en"] })).total,
      ).toBe(0);
      expect(
        (
          await rpc("tools/call", {
            name: "catalog_quality",
            arguments: { languages: Array(6).fill("en") },
          })
        ).body.result.isError,
      ).toBe(true);
      expect(JSON.stringify(result)).not.toContain("Apple foreign");
    } finally {
      await ds
        .getRepository(ProductTranslation)
        .delete(["quality-t1", "quality-t2"]);
      await ds
        .getRepository(Product)
        .delete([...products.map((product) => product.id), "quality-deleted"]);
    }
  });
  it("isolates order and catalog channel and excludes note content", async () => {
    expect(await business.order("a", "FOREIGN")).toEqual({ found: false });
    const order = await business.order("a", "ORDER-0");
    expect(JSON.stringify(order)).not.toContain("SECRET");
    expect(order.timeline).toHaveLength(1);
    const catalog = await business.catalog("a", { query: "apple", offset: 0 });
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0].translations[0].issues).toEqual([
      "missing_description",
    ]);
  });
  it("denies authentication, origin/host escalation, arbitrary methods, writes and invalid inputs", async () => {
    expect((await rpc("tools/list", undefined, "invalid")).status).toBe(401);
    expect(
      (
        await rpc("tools/list", undefined, token, {
          Origin: "https://evil.example",
        })
      ).status,
    ).toBe(403);
    const rejectedHost = await new Promise<number | undefined>(
      (resolve, reject) => {
        const req = request(
          `${base}/mcp`,
          { method: "POST", headers: { Host: "evil.example" } },
          (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode));
          },
        );
        req.on("error", reject);
        req.end();
      },
    );
    expect(rejectedHost).toBe(403);
    expect(
      (await globalThis.fetch(`${base}/mcp`, { method: "DELETE" })).status,
    ).toBe(405);
    expect((await rpc("graphql", { query: "mutation {}" })).status).toBe(400);
    const write = await rpc("tools/call", {
      name: "refund_order",
      arguments: {},
    });
    expect(write.body.error ?? write.body.result?.isError).toBeTruthy();
    const crossChannel = await rpc("tools/call", {
      name: "order_lookup",
      arguments: { code: "ORDER-0", channelId: "b" },
    });
    expect(crossChannel.body.result.isError).toBe(true);
    const bounds = await rpc("tools/call", {
      name: "catalog_search",
      arguments: { query: "a", offset: 10001 },
    });
    expect(bounds.body.result.isError).toBe(true);
  });
  it("requires a live administrator, owns management and respects role downgrade immediately", async () => {
    await expect(
      service.provision(ctx, {
        name: "bad",
        channelId: "b",
        scopes: ["sales:read"],
        expiresInDays: 1,
      }),
    ).rejects.toThrow();
    const role = await ds.getRepository(Role).findOneByOrFail({ id: "role" });
    role.permissions = [Permission.ReadCatalog];
    await ds.getRepository(Role).save(role);
    const listed = await rpc("tools/list");
    expect(
      listed.body.result.tools.map((tool: { name: string }) => tool.name),
    ).toEqual(["catalog_quality", "catalog_search"]);
    for (const name of ["sales_summary", "top_products"]) {
      const result = await rpc("tools/call", {
        name,
        arguments: {
          from: "2026-01-01T00:00:00Z",
          to: "2026-01-02T00:00:00Z",
          ...(name === "top_products" ? { currency: "PLN" } : {}),
        },
      });
      expect(result.body.error ?? result.body.result?.isError).toBeTruthy();
    }
    await expect(service.management(ctx)).rejects.toThrow();
    await ds.getRepository(User).update("owner", { deletedAt: new Date() });
    expect((await rpc("tools/list")).status).toBe(401);
    await ds.getRepository(User).update("owner", { deletedAt: null });
    role.permissions = [Permission.SuperAdmin];
    await ds.getRepository(Role).save(role);
  });
  it("allows sales analytics with ReadOrder alone without adding catalog or order lookup access", async () => {
    const grant = await service.provision(ctx, {
      name: "Sales only",
      channelId: "a",
      scopes: ["sales:read"],
      expiresInDays: 1,
    });
    await ds
      .getRepository(Role)
      .update("role", { permissions: [Permission.ReadOrder] });
    try {
      const listed = await rpc("tools/list", undefined, grant.token);
      expect(
        listed.body.result.tools
          .map((tool: { name: string }) => tool.name)
          .sort(),
      ).toEqual(["sales_summary", "top_products"]);
      const result = await rpc(
        "tools/call",
        {
          name: "sales_summary",
          arguments: {
            from: "2026-01-01T00:00:00Z",
            to: "2026-01-10T00:00:00Z",
          },
        },
        grant.token,
      );
      expect(result.body.result.isError).not.toBe(true);
    } finally {
      await ds
        .getRepository(Role)
        .update("role", { permissions: [Permission.SuperAdmin] });
    }
  });
  it("fails closed on expired/revoked connections and does not audit arguments or secrets", async () => {
    await ds
      .getRepository(McpConnection)
      .update(connectionId, { expiresAt: new Date(0) });
    expect((await rpc("tools/list")).status).toBe(401);
    await ds
      .getRepository(McpConnection)
      .update(connectionId, { expiresAt: new Date("2099-01-01") });
    await service.revoke(ctx, connectionId);
    expect((await rpc("tools/list")).status).toBe(401);
    const audit = await ds.getRepository(McpActivity).find();
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(audit)).not.toMatch(/SECRET|ORDER-0|dmcp_/);
    expect(
      await ds.getRepository(McpConnection).countBy({ revokedAt: IsNull() }),
    ).toBe(0);
  });
  it("sanitizes audit storage failures before SDK error serialization", async () => {
    const response = await globalThis.fetch(`${base}/audit-failure`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "order_lookup", arguments: { code: "ORDER-0" } },
      }),
    });
    const result = await response.json();
    expect(result.result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("Audit unavailable");
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(JSON.stringify(result)).not.toContain("grossMinorUnits");
  });

  const verifier = "v".repeat(43);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const callback = "https://chatgpt.com/connector/oauth/fixture";
  const form = (path: string, data: Record<string, string>) =>
    globalThis.fetch(`${base}/mcp/oauth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "chatgpt-fixture",
        resource: `${base}/mcp`,
        ...data,
      }),
    });
  const begin = async (overrides: Record<string, string> = {}) => {
    const query = new URLSearchParams({
      client_id: "chatgpt-fixture",
      response_type: "code",
      redirect_uri: callback,
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope: "catalog:read",
      state: "client-state",
      resource: `${base}/mcp`,
      ...overrides,
    });
    return globalThis.fetch(`${base}/mcp/oauth/authorize?${query}`, {
      redirect: "manual",
    });
  };
  const grant = async (overrides: Record<string, string> = {}) => {
    const response = await begin(overrides);
    expect(response.status).toBe(302);
    const target = new URL(response.headers.get("location")!);
    const handle = target.searchParams.get("oauth_request")!;
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    const consentResponse = await globalThis.fetch(
      `${base}/mcp/oauth/requests/${handle}`,
      { headers: { Cookie: cookie } },
    );
    expect(consentResponse.status).toBe(200);
    const consent = await consentResponse.json();
    expect(consent.channelIds).toEqual(["a"]);
    expect(consent.channels).toEqual([{ id: "a", name: "Main store" }]);
    const approve = await globalThis.fetch(
      `${base}/mcp/oauth/requests/${handle}`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: base,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          approve: true,
          csrf: consent.csrf,
          channelId: "a",
        }),
      },
    );
    expect(approve.status).toBe(200);
    const redirect = new URL((await approve.json()).redirect);
    expect(redirect.origin).toBe(
      new URL(overrides.redirect_uri ?? callback).origin,
    );
    expect(redirect.searchParams.get("state")).toBe("client-state");
    return {
      code: redirect.searchParams.get("code")!,
      handle,
      cookie,
      csrf: consent.csrf as string,
    };
  };
  const exchange = (code: string, overrides: Record<string, string> = {}) =>
    form("token", {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: callback,
      ...overrides,
    });

  it("publishes resource discovery and a meaningful OAuth challenge without unsupported capability claims", async () => {
    const resource = await (
      await globalThis.fetch(`${base}/.well-known/oauth-protected-resource/mcp`)
    ).json();
    expect(resource.resource).toBe(`${base}/mcp`);
    const metadata = await (
      await globalThis.fetch(`${base}/.well-known/oauth-authorization-server`)
    ).json();
    expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);
    expect(metadata.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(metadata.registration_endpoint).toBeUndefined();
    expect(
      metadata.authorization_response_iss_parameter_supported,
    ).toBeUndefined();
    const denied = await globalThis.fetch(`${base}/mcp`, { method: "POST" });
    expect(denied.status).toBe(401);
    expect(denied.headers.get("www-authenticate")).toContain(
      "oauth-protected-resource/mcp",
    );
  });
  it("runs real HTTP SDK authorization, token, authenticated MCP, refresh and revoke against migrated storage", async () => {
    const authorized = await grant();
    const response = await exchange(authorized.code);
    expect(response.status).toBe(200);
    const tokens = await response.json();
    expect(
      (await rpc("tools/list", undefined, tokens.access_token)).status,
    ).toBe(200);
    expect((await exchange(authorized.code)).status).toBe(400);
    const refreshed = await form("token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    expect(refreshed.status).toBe(200);
    const next = await refreshed.json();
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    const rows = JSON.stringify(await ds.getRepository(McpOAuthToken).find());
    expect(rows).not.toContain(tokens.access_token);
    expect(rows).not.toContain(tokens.refresh_token);
    expect(
      JSON.stringify(await ds.getRepository(McpOAuthRequest).find()),
    ).not.toContain(authorized.code);
    const revoked = await form("revoke", { token: next.refresh_token });
    expect(revoked.status).toBe(200);
    expect((await rpc("tools/list", undefined, next.access_token)).status).toBe(
      401,
    );
  });
  it.each(["127.0.0.1", "[::1]"])(
    "exchanges a public PKCE grant for an exact HTTP %s callback",
    async (host) => {
      const redirect = `http://${host}:19876/callback?registered=1`;
      const authorized = await grant({ redirect_uri: redirect });
      const response = await exchange(authorized.code, {
        redirect_uri: redirect,
      });
      expect(response.status).toBe(200);
      const tokens = await response.json();
      expect(
        (await rpc("tools/list", undefined, tokens.access_token)).status,
      ).toBe(200);
    },
  );
  it("does not relax loopback client, host, port, path or existing query matching", async () => {
    const redirect = "http://127.0.0.1:19876/callback?registered=1";
    expect(
      (await begin({ client_id: "unknown", redirect_uri: redirect })).status,
    ).toBe(400);
    for (const changed of [
      "http://localhost:19876/callback?registered=1",
      "http://127.0.0.2:19876/callback?registered=1",
      "http://127.0.0.1:19877/callback?registered=1",
      "http://127.0.0.1:19876/other?registered=1",
      "http://127.0.0.1:19876/callback?registered=2",
      "http://127.0.0.1:19876/callback",
      "http://127.1:19876/callback?registered=1",
    ]) {
      expect((await begin({ redirect_uri: changed })).status).toBe(400);
      const authorized = await grant({ redirect_uri: redirect });
      expect(
        (await exchange(authorized.code, { redirect_uri: changed })).status,
      ).toBe(400);
      expect(
        (await exchange(authorized.code, { redirect_uri: redirect })).status,
      ).toBe(200);
    }
  });
  it("returns no channel names or IDs when live roles no longer allow the requested scope", async () => {
    const response = await begin({ scope: "sales:read" });
    const target = new URL(response.headers.get("location")!);
    const handle = target.searchParams.get("oauth_request")!;
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    await ds
      .getRepository(Role)
      .update("role", { permissions: [Permission.ReadCatalog] });
    try {
      const consent = await globalThis.fetch(
        `${base}/mcp/oauth/requests/${handle}`,
        { headers: { Cookie: cookie } },
      );
      expect(consent.status).toBe(200);
      const body = await consent.json();
      expect(body.channelIds).toEqual([]);
      expect(body.channels).toEqual([]);
      expect(JSON.stringify(body)).not.toContain("Main store");
    } finally {
      await ds
        .getRepository(Role)
        .update("role", { permissions: [Permission.SuperAdmin] });
    }
  });
  it("rejects foreign clients, redirects, resources, PKCE downgrade, unknown scope and invalid consent bindings", async () => {
    expect((await begin({ client_id: "attacker" })).status).toBe(400);
    expect(
      (await begin({ redirect_uri: "https://evil.example/callback" })).status,
    ).toBe(400);
    const invalidOverrides: Record<string, string>[] = [
      { resource: "https://evil.example/mcp" },
      { code_challenge_method: "plain" },
      { scope: "orders:write" },
      { code_challenge: "invalid" },
    ];
    for (const override of invalidOverrides) {
      const response = await begin(override);
      expect(response.status).toBe(302);
      expect(
        new URL(response.headers.get("location")!).searchParams.get("error"),
      ).toBeTruthy();
    }
    const response = await begin();
    const handle = new URL(response.headers.get("location")!).searchParams.get(
      "oauth_request",
    )!;
    expect(
      (await globalThis.fetch(`${base}/mcp/oauth/requests/${handle}`)).status,
    ).toBe(403);
    const authorized = await grant();
    const decision = await globalThis.fetch(
      `${base}/mcp/oauth/requests/${authorized.handle}`,
      {
        method: "POST",
        headers: {
          Cookie: authorized.cookie,
          Origin: "https://evil.example",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          approve: true,
          csrf: authorized.csrf,
          channelId: "a",
        }),
      },
    );
    expect(decision.status).toBe(403);
    expect(
      (
        await exchange(authorized.code, {
          resource: "https://evil.example/mcp",
        })
      ).status,
    ).toBe(400);
    expect(
      (await exchange(authorized.code, { code_verifier: "wrong".repeat(10) }))
        .status,
    ).toBe(400);
    expect(
      (
        await exchange(authorized.code, {
          redirect_uri: "https://evil.example",
        })
      ).status,
    ).toBe(400);
    expect((await exchange(authorized.code)).status).toBe(200);
  });
  it("revokes the grant on refresh reuse, immediately applies recipient downgrade and rejects resource mismatch", async () => {
    const tokens = await (await exchange((await grant()).code)).json();
    const refreshed = await (
      await form("token", {
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      })
    ).json();
    expect(
      (
        await form("token", {
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
        })
      ).status,
    ).toBe(400);
    expect(
      (await rpc("tools/list", undefined, refreshed.access_token)).status,
    ).toBe(401);
    const active = await (await exchange((await grant()).code)).json();
    await ds
      .getRepository(Role)
      .update("role", { permissions: [Permission.ReadOrder] });
    expect(
      (await rpc("tools/list", undefined, active.access_token)).status,
    ).toBe(401);
    await ds
      .getRepository(Role)
      .update("role", { permissions: [Permission.SuperAdmin] });
    await ds
      .getRepository(McpOAuthToken)
      .update(
        { id: tokenDigest(active.access_token) },
        { resource: "https://foreign.example/mcp" },
      );
    expect(
      (await rpc("tools/list", undefined, active.access_token)).status,
    ).toBe(401);
  });
  it("rolls back connection creation when audit fails but persists revocation when audit fails", async () => {
    const before = await ds.getRepository(McpConnection).count();
    vi.spyOn(service, "audit").mockRejectedValue(new Error("audit failed"));
    await expect(
      service.provision(ctx, {
        name: "fail",
        channelId: "a",
        scopes: ["catalog:read"],
        expiresInDays: 1,
      }),
    ).rejects.toThrow();
    expect(await ds.getRepository(McpConnection).count()).toBe(before);
    await expect(service.revoke(ctx, connectionId)).rejects.toThrow();
    await expect(service.authenticate(token)).rejects.toThrow();
  });
  it.each(["revoked", "deleted", "permissions", "missing"])(
    "returns invalid_grant rather than server_error for %s code and refresh grants",
    async (reason) => {
      const forCode = await grant();
      const issued = await (await exchange((await grant()).code)).json();
      const request = await ds
        .getRepository(McpOAuthRequest)
        .findOneByOrFail({ codeHash: tokenDigest(forCode.code) });
      const credential = await ds
        .getRepository(McpOAuthToken)
        .findOneByOrFail({ id: tokenDigest(issued.refresh_token) });
      if (reason === "revoked") {
        await ds
          .getRepository(McpConnection)
          .update(request.connectionId!, { revokedAt: new Date() });
        await ds
          .getRepository(McpConnection)
          .update(credential.connectionId, { revokedAt: new Date() });
      } else if (reason === "missing") {
        await ds.getRepository(McpConnection).delete(request.connectionId!);
        await ds.getRepository(McpConnection).delete(credential.connectionId);
      } else if (reason === "deleted") {
        await ds.getRepository(User).update("owner", { deletedAt: new Date() });
      } else {
        await ds
          .getRepository(Role)
          .update("role", { permissions: [Permission.ReadOrder] });
      }
      for (const response of [
        await exchange(forCode.code),
        await form("token", {
          grant_type: "refresh_token",
          refresh_token: issued.refresh_token,
        }),
      ]) {
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe("invalid_grant");
      }
    },
  );
  it("preserves sanitized infrastructure server_error responses during code and refresh exchange", async () => {
    const issued = await (await exchange((await grant()).code)).json();
    const forCode = await grant();
    vi.spyOn(service, "access").mockRejectedValue(
      new Error("SECRET DATABASE INTERNALS"),
    );
    for (const response of [
      await exchange(forCode.code),
      await form("token", {
        grant_type: "refresh_token",
        refresh_token: issued.refresh_token,
      }),
    ]) {
      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body.error).toBe("server_error");
      expect(JSON.stringify(body)).not.toContain("SECRET");
    }
  });
  it("never expands a credential's minted scopes when recipient permissions are regained", async () => {
    const authorized = await grant({ scope: "catalog:read orders:read" });
    await ds
      .getRepository(Role)
      .update("role", { permissions: [Permission.ReadCatalog] });
    const issued = await (await exchange(authorized.code)).json();
    expect(issued.scope).toBe("catalog:read");
    await ds
      .getRepository(Role)
      .update("role", { permissions: [Permission.SuperAdmin] });
    expect((await oauth.authenticate(issued.access_token)).scopes).toEqual([
      "catalog:read",
    ]);
    expect(
      (
        await form("token", {
          grant_type: "refresh_token",
          refresh_token: issued.refresh_token,
          scope: "catalog:read orders:read",
        })
      ).status,
    ).toBe(400);
    const refreshed = await (
      await form("token", {
        grant_type: "refresh_token",
        refresh_token: issued.refresh_token,
      })
    ).json();
    expect(refreshed.scope).toBe("catalog:read");
    expect((await oauth.authenticate(refreshed.access_token)).scopes).toEqual([
      "catalog:read",
    ]);
  });
  it("enforces consent CSRF, denial, expiry and one-use approval; expires codes and access tokens", async () => {
    const response = await begin();
    const handle = new URL(response.headers.get("location")!).searchParams.get(
      "oauth_request",
    )!;
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    const url = `${base}/mcp/oauth/requests/${handle}`;
    const consent = await (
      await globalThis.fetch(url, { headers: { Cookie: cookie } })
    ).json();
    const decision = (body: unknown, origin = base) =>
      globalThis.fetch(url, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    expect(
      (await decision({ approve: true, csrf: "x".repeat(64), channelId: "a" }))
        .status,
    ).toBe(403);
    expect(
      (await decision({ approve: true, csrf: consent.csrf, channelId: "b" }))
        .status,
    ).toBe(403);
    const denied = await decision({
      approve: false,
      csrf: consent.csrf,
      channelId: "a",
    });
    expect(
      new URL((await denied.json()).redirect).searchParams.get("error"),
    ).toBe("access_denied");
    expect(
      (await decision({ approve: true, csrf: consent.csrf, channelId: "a" }))
        .status,
    ).toBe(403);
    const expired = await grant();
    await ds
      .getRepository(McpOAuthRequest)
      .update(
        { codeHash: tokenDigest(expired.code) },
        { expiresAt: new Date(0) },
      );
    expect((await exchange(expired.code)).status).toBe(400);
    const active = await grant();
    const tokens = await (await exchange(active.code)).json();
    await ds
      .getRepository(McpOAuthToken)
      .update(
        { id: tokenDigest(tokens.access_token) },
        { expiresAt: new Date(0) },
      );
    expect(
      (await rpc("tools/list", undefined, tokens.access_token)).status,
    ).toBe(401);
  });
  it("issues to a selected recipient, intersects live permissions and permits a channel manager to revoke departed recipients", async () => {
    await ds.getRepository(Role).save({
      id: "reader",
      permissions: [Permission.ReadCatalog],
      channels: [{ id: "a" }],
    });
    await ds.getRepository(User).save({
      id: "recipient",
      verified: true,
      deletedAt: null,
      roles: [{ id: "reader" }],
    });
    await ds.getRepository(Administrator).save({
      id: "recipient-admin",
      deletedAt: null,
      user: { id: "recipient" },
    });
    const issued = await service.provision(ctx, {
      name: "recipient",
      ownerUserId: "recipient",
      channelId: "a",
      scopes: ["catalog:read"],
      expiresInDays: 1,
    });
    expect(issued.connection.ownerUserId).toBe("recipient");
    expect(issued.connection.issuerUserId).toBe("owner");
    expect((await service.authenticate(issued.token)).scopes).toEqual([
      "catalog:read",
    ]);
    await expect(
      service.provision(ctx, {
        name: "escalate",
        ownerUserId: "recipient",
        channelId: "a",
        scopes: ["orders:read"],
        expiresInDays: 1,
      }),
    ).rejects.toThrow();
    await ds.getRepository(User).update("recipient", { deletedAt: new Date() });
    await expect(service.authenticate(issued.token)).rejects.toThrow();
    expect(
      (await service.list(ctx, 0)).some(
        (entry) => entry.id === issued.connection.id,
      ),
    ).toBe(true);
    await service.revoke(ctx, issued.connection.id);
    expect(
      (
        await ds
          .getRepository(McpConnection)
          .findOneByOrFail({ id: issued.connection.id })
      ).revokedAt,
    ).not.toBeNull();
  });
  it("applies browse, language, enabled and completeness filters BEFORE deterministic pagination", async () => {
    for (let i = 0; i < 25; i++) {
      await ds.getRepository(Product).save({
        id: `z${String(i).padStart(2, "0")}`,
        enabled: i % 2 === 0,
        deletedAt: null,
        channels: [{ id: "a" }],
      });
      await ds.getRepository(ProductTranslation).save({
        id: `zt${i}`,
        base: { id: `z${String(i).padStart(2, "0")}` },
        languageCode: LanguageCode.pl,
        name: `Produkt ${i}`,
        slug: `produkt-${i}`,
        description: i % 2 === 0 ? "opis" : "",
      });
    }
    const filtered = await business.catalog("a", {
      query: "",
      offset: 0,
      language: "pl",
      enabled: true,
      completeness: "complete",
    });
    expect(filtered.items).toHaveLength(13);
    expect(filtered.hasMore).toBe(false);
    expect(filtered.nextOffset).toBeNull();
    await ds.getRepository(ProductTranslation).save({
      id: "extra-en",
      base: { id: "z00" },
      languageCode: LanguageCode.en,
      name: "English exclusive",
      slug: "exclusive",
      description: "Complete",
    });
    expect(
      (
        await business.catalog("a", {
          query: "exclusive",
          offset: 0,
          language: "pl",
        })
      ).items,
    ).toHaveLength(0);
    expect(
      (
        await business.catalog("a", {
          query: "exclusive",
          offset: 0,
          language: "en",
        })
      ).items,
    ).toHaveLength(1);
    const first = await business.catalog("a", { query: "", offset: 0 });
    expect(first.items).toHaveLength(20);
    expect(first.hasMore).toBe(true);
    const second = await business.catalog("a", {
      query: "",
      offset: first.nextOffset!,
    });
    expect(
      first.items.some((entry) =>
        second.items.some((other) => other.id === entry.id),
      ),
    ).toBe(false);
    const missing = await business.catalog("a", {
      query: "",
      offset: 0,
      language: "de",
      completeness: "incomplete",
    });
    expect(missing.items.length).toBe(20);
    expect(missing.items.some((entry) => entry.id === "foreign")).toBe(false);
  });
});
