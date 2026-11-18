import "reflect-metadata";
import process from "node:process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  Channel,
  LanguageCode,
  Product,
  ProductTranslation,
} from "@deenruv/core";
import { DataSource, EntitySchema } from "typeorm";
import { McpBusinessService } from "../../dist/plugin-server/business.service.js";

// These minimal schemas retain the real core entity identities and execute the
// production service's queries, without bootstrapping a store or mocking SQL.
const entities = [
  new EntitySchema<Channel>({
    name: "Channel",
    target: Channel,
    columns: { id: { type: String, primary: true } },
  }),
  new EntitySchema<Product>({
    name: "Product",
    target: Product,
    columns: {
      id: { type: String, primary: true },
      enabled: { type: Boolean },
      deletedAt: { type: Date, nullable: true },
    },
    relations: {
      channels: { type: "many-to-many", target: "Channel", joinTable: true },
    },
  }),
  new EntitySchema<ProductTranslation>({
    name: "ProductTranslation",
    target: ProductTranslation,
    columns: {
      id: { type: String, primary: true },
      languageCode: { type: String },
      name: { type: String, nullable: true },
      slug: { type: String, nullable: true },
      description: { type: String, nullable: true },
    },
    relations: {
      base: { type: "many-to-one", target: "Product", joinColumn: true },
    },
  }),
];

describe("catalog quality correlated translation predicates", () => {
  let db: DataSource;
  let business: McpBusinessService;
  const socket = process.env.MCP_CATALOG_TEST_PG_SOCKET;
  beforeAll(async () => {
    // Optional PostgreSQL runs use ONLY a disposable local Unix socket, never a
    // store URL. The default suite remains self-contained and in-memory.
    if (
      socket &&
      !socket.startsWith("/tmp/opencode/mcp-catalog-quality-runtime/")
    )
      throw new Error(
        "PostgreSQL regression requires its isolated runtime socket",
      );
    db = new DataSource({
      ...(socket
        ? {
            type: "postgres" as const,
            host: socket,
            username: "postgres",
            database: "catalog_quality_regression",
          }
        : { type: "sqljs" as const }),
      entities,
      synchronize: true,
      logging: process.env.MCP_CATALOG_TEST_SQL === "1" ? ["query"] : false,
    });
    await db.initialize();
    business = new McpBusinessService({ rawConnection: db });
  });
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
  });
  beforeEach(async () => {
    await db.synchronize(true);
    await db.getRepository(Channel).save([{ id: "main" }, { id: "foreign" }]);
    await db.getRepository(Product).save(
      Array.from({ length: 22 }, (_, index) => ({
        id: `p${index}`,
        enabled: index !== 21,
        deletedAt: null,
        channels: [{ id: "main" }],
      })),
    );
    await db.getRepository(ProductTranslation).save(
      Array.from({ length: 22 }, (_, index) => ({
        id: `t${index}`,
        base: { id: `p${index}` },
        languageCode: LanguageCode.en,
        name: "Name",
        slug: "slug",
        description: "<p></p>",
      })),
    );
  });
  const quality = () => business.catalogQuality("main", { languages: ["en"] });
  const counts = {
    language: "en",
    missingTranslation: 0,
    missingName: 0,
    missingSlug: 0,
    missingDescription: 0,
    incomplete: 0,
    complete: 22,
  };

  it("counts all 22 complete products, including disabled products", async () => {
    expect(await quality()).toMatchObject({
      total: 22,
      enabled: 21,
      disabled: 1,
      truncated: false,
      translations: [counts],
    });
  });

  it.each(["name", "slug", "description"] as const)(
    "correlates a single blank %s to only its own product (including beyond the first 20)",
    async (field) => {
      await db
        .getRepository(ProductTranslation)
        .update("t21", { [field]: "   " });
      expect(await quality()).toMatchObject({
        total: 22,
        translations: [
          {
            ...counts,
            [`missing${field[0].toUpperCase()}${field.slice(1)}`]: 1,
            incomplete: 1,
            complete: 21,
          },
        ],
      });
    },
  );

  it.each(["other language", "foreign channel", "deleted product"] as const)(
    "ignores blank slug/description on an %s",
    async (source) => {
      const id = source === "other language" ? "p0" : source;
      if (source !== "other language")
        await db.getRepository(Product).save({
          id,
          enabled: true,
          deletedAt: source === "deleted product" ? new Date() : null,
          channels: [{ id: source === "foreign channel" ? "foreign" : "main" }],
        });
      await db.getRepository(ProductTranslation).save({
        id: "unrelated",
        base: { id },
        languageCode:
          source === "other language" ? LanguageCode.pl : LanguageCode.en,
        name: "Name",
        slug: "",
        description: " ",
      });
      expect(await quality()).toMatchObject({
        total: 22,
        translations: [counts],
      });
    },
  );

  it("treats missing translations and duplicate NULL/blank rows conservatively per product", async () => {
    await db.getRepository(ProductTranslation).delete("t0");
    await db.query(
      `INSERT INTO product_translation (id, "languageCode", name, slug, description, "baseId") VALUES ('duplicate', 'en', NULL, ' ', NULL, 'p21')`,
    );
    expect(await quality()).toMatchObject({
      total: 22,
      translations: [
        {
          ...counts,
          missingTranslation: 1,
          missingName: 2,
          missingSlug: 2,
          missingDescription: 2,
          incomplete: 2,
          complete: 20,
        },
      ],
    });
  });
});
