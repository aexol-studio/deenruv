import {
  Table,
  TableIndex,
  type MigrationInterface,
  type QueryRunner,
} from "typeorm";

/** Explicit, opt-in initial migration; compatible with configured naming strategy/prefix/schema. */
export class CreateMcpTables1794820000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    const driver = runner.connection.driver;
    const connection = runner.connection.getMetadata("McpConnection");
    const activity = runner.connection.getMetadata("McpActivity");
    const text = driver.normalizeType({ type: "simple-json" });
    const date = driver.normalizeType({ type: Date });
    const columnName = (metadata: typeof connection, property: string) => {
      const column = metadata.findColumnWithPropertyName(property);
      if (!column) throw new Error(`Missing MCP column ${property}`);
      return column.databaseName;
    };
    await runner.createTable(
      new Table({
        name: connection.tablePath,
        columns: [
          {
            name: columnName(connection, "id"),
            type: "varchar",
            length: "36",
            isPrimary: true,
          },
          {
            name: columnName(connection, "name"),
            type: "varchar",
            length: "80",
          },
          {
            name: columnName(connection, "tokenHash"),
            type: "varchar",
            length: "64",
          },
          {
            name: columnName(connection, "ownerUserId"),
            type: "varchar",
            length: "64",
          },
          {
            name: columnName(connection, "channelId"),
            type: "varchar",
            length: "64",
          },
          { name: columnName(connection, "scopes"), type: text },
          { name: columnName(connection, "createdAt"), type: date },
          { name: columnName(connection, "expiresAt"), type: date },
          {
            name: columnName(connection, "revokedAt"),
            type: date,
            isNullable: true,
          },
        ],
        indices: [
          new TableIndex({
            name: connection.indices.find((index) => index.isUnique)?.name,
            columnNames: [columnName(connection, "tokenHash")],
            isUnique: true,
          }),
        ],
      }),
    );
    await runner.createTable(
      new Table({
        name: activity.tablePath,
        columns: [
          {
            name: columnName(activity, "id"),
            type: "varchar",
            length: "36",
            isPrimary: true,
          },
          {
            name: columnName(activity, "connectionId"),
            type: "varchar",
            length: "36",
          },
          { name: columnName(activity, "createdAt"), type: date },
          {
            name: columnName(activity, "action"),
            type: "varchar",
            length: "64",
          },
          {
            name: columnName(activity, "outcome"),
            type: "varchar",
            length: "16",
          },
        ],
        indices: [
          new TableIndex({
            name: activity.indices[0]?.name,
            columnNames: [
              columnName(activity, "connectionId"),
              columnName(activity, "createdAt"),
            ],
          }),
        ],
      }),
    );
  }
  async down(): Promise<void> {
    throw new Error(
      "Forward-only migration: remove MCP tables only through an explicitly reviewed maintenance migration",
    );
  }
}
