import {
  Table,
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from "typeorm";

/** Run after the original MCP migration for both new and existing installations. */
export class AddMcpOAuth1794820001000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    const metadata = runner.connection.getMetadata("McpConnection");
    const issuer = metadata.findColumnWithPropertyName("issuerUserId")!;
    await runner.addColumn(
      metadata.tablePath,
      new TableColumn({
        name: issuer.databaseName,
        type: "varchar",
        length: "64",
        isNullable: true,
      }),
    );
    const escape = (name: string) => runner.connection.driver.escape(name);
    const owner = metadata.findColumnWithPropertyName("ownerUserId")!;
    await runner.query(
      `UPDATE ${runner.connection.driver
        .buildTableName(metadata.tableName, metadata.schema, metadata.database)
        .split(".")
        .map(escape)
        .join(
          ".",
        )} SET ${escape(issuer.databaseName)} = ${escape(owner.databaseName)}`,
    );
    for (const entity of ["McpOAuthRequest", "McpOAuthToken"]) {
      const table = runner.connection.getMetadata(entity);
      await runner.createTable(
        new Table({
          name: table.tablePath,
          columns: table.columns.map((column) => ({
            name: column.databaseName,
            type: runner.connection.driver.normalizeType(column),
            length: column.length || undefined,
            isPrimary: column.isPrimary,
            isNullable: column.isNullable,
          })),
        }),
      );
    }
  }
  async down(): Promise<void> {
    throw new Error(
      "Forward-only migration: use a reviewed maintenance migration",
    );
  }
}
