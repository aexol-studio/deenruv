import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { DataSource, DefaultNamingStrategy } from "typeorm";
import {
  McpActivity,
  McpConnection,
  McpOAuthRequest,
  McpOAuthToken,
} from "../../dist/plugin-server/entities.js";
import { AddMcpOAuth1794820001000 } from "../../dist/plugin-server/oauth-migration.js";
import { CreateMcpTables1794820000000 } from "../../dist/plugin-server/migration.js";

describe("opt-in initial migration", () => {
  it("upgrades an existing connection without losing its bearer hash, owner or audit", async () => {
    const db = new DataSource({
      type: "sqljs",
      entities: [McpConnection, McpActivity, McpOAuthRequest, McpOAuthToken],
      migrations: [CreateMcpTables1794820000000],
      synchronize: false,
    });
    await db.initialize();
    try {
      await db.runMigrations();
      await db.query(
        `INSERT INTO mcp_connection
        (id, name, tokenHash, ownerUserId, channelId, scopes, createdAt, expiresAt, revokedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          "existing",
          "existing",
          "a".repeat(64),
          "original-owner",
          "a",
          '["catalog:read"]',
          "2026-01-01 00:00:00",
          "2099-01-01 00:00:00",
          null,
        ],
      );
      await db.getRepository(McpActivity).insert({
        id: "audit",
        connectionId: "existing",
        createdAt: new Date(),
        action: "connection.create",
        outcome: "ok",
      });
      await new AddMcpOAuth1794820001000().up(db.createQueryRunner());
      const row = await db
        .getRepository(McpConnection)
        .findOneByOrFail({ id: "existing" });
      expect(row.issuerUserId).toBe("original-owner");
      expect(row.tokenHash).toBe("a".repeat(64));
      expect(await db.getRepository(McpActivity).count()).toBe(1);
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );
    } finally {
      await db.destroy();
    }
  });
  it("matches entity schema exactly, respects prefixes and does not enable synchronization", async () => {
    const db = new DataSource({
      type: "sqljs",
      synchronize: false,
      entityPrefix: "shop_",
      entities: [McpConnection, McpActivity, McpOAuthRequest, McpOAuthToken],
      migrations: [CreateMcpTables1794820000000, AddMcpOAuth1794820001000],
    });
    await db.initialize();
    try {
      expect(await db.createQueryRunner().hasTable("shop_mcp_connection")).toBe(
        false,
      );
      await db.runMigrations();
      expect(await db.createQueryRunner().hasTable("shop_mcp_connection")).toBe(
        true,
      );
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );
      expect(await db.runMigrations()).toEqual([]);
    } finally {
      await db.destroy();
    }
  });
  it("respects a shop's column naming strategy", async () => {
    class SnakeColumns extends DefaultNamingStrategy {
      columnName(property: string, customName: string, prefixes: string[]) {
        return [
          ...prefixes,
          customName ||
            property.replace(/[A-Z]/g, (value) => `_${value.toLowerCase()}`),
        ].join("_");
      }
    }
    const db = new DataSource({
      type: "sqljs",
      synchronize: false,
      namingStrategy: new SnakeColumns(),
      entities: [McpConnection, McpActivity, McpOAuthRequest, McpOAuthToken],
      migrations: [CreateMcpTables1794820000000, AddMcpOAuth1794820001000],
    });
    await db.initialize();
    try {
      await db.runMigrations();
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );
    } finally {
      await db.destroy();
    }
  });
});
