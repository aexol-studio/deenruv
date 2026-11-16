import { randomUUID } from "node:crypto";
import {
  Inject,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
} from "@nestjs/common";
import {
  Administrator,
  Channel,
  Permission,
  RequestContext,
  TransactionalConnection,
} from "@deenruv/core";
import { In, IsNull, type EntityManager } from "typeorm";
import { z } from "zod";
import { McpActivity, McpConnection } from "./entities.js";
import {
  effectiveScopes,
  newToken,
  provisionSchema,
  tokenDigest,
  type McpScope,
  type OwnerAccess,
} from "./policy.js";
import { MCP_OPTIONS, type McpPluginOptions } from "./options.js";

export interface McpAccess {
  connection: McpConnection;
  scopes: McpScope[];
}

@Injectable()
export class McpConnectionService {
  constructor(
    @Inject(TransactionalConnection)
    private readonly db: Pick<TransactionalConnection, "rawConnection">,
    @Inject(MCP_OPTIONS) private readonly options: McpPluginOptions,
  ) {}

  async owner(userId: string): Promise<OwnerAccess> {
    const administrator = await this.db.rawConnection
      .getRepository(Administrator)
      .findOne({
        where: { user: { id: userId }, deletedAt: IsNull() },
        relations: { user: { roles: { channels: true } } },
      });
    const user = administrator?.user;
    return {
      active: !!user && !user.deletedAt && user.verified,
      roles:
        user?.roles.map((role) => ({
          permissions: role.permissions,
          channelIds: role.channels.map((channel) => String(channel.id)),
        })) ?? [],
    };
  }

  async authenticate(token: string): Promise<McpAccess> {
    if (!/^dmcp_[A-Za-z0-9_-]{43}$/.test(token))
      throw new UnauthorizedException();
    const connection = await this.db.rawConnection
      .getRepository(McpConnection)
      .findOneBy({ tokenHash: tokenDigest(token) });
    if (!connection) throw new UnauthorizedException();
    return this.access(connection);
  }

  async access(connection: McpConnection): Promise<McpAccess> {
    const owner = await this.owner(connection.ownerUserId);
    const exists = await this.db.rawConnection
      .getRepository(Channel)
      .existsBy({ id: connection.channelId });
    const scopes = exists
      ? effectiveScopes(connection, owner, this.options.allowedChannelIds)
      : [];
    if (!scopes.length) throw new UnauthorizedException();
    return { connection, scopes };
  }

  /** Re-read roles/deletion status rather than trusting a possibly cached admin session. */
  async management(ctx: RequestContext): Promise<string> {
    if (!ctx?.activeUserId) throw new ForbiddenException();
    const id = String(ctx.activeUserId);
    const owner = await this.owner(id);
    if (
      !owner.active ||
      !owner.roles.some(
        (role) =>
          role.channelIds.includes(String(ctx.channelId)) &&
          role.permissions.includes(Permission.SuperAdmin),
      )
    )
      throw new ForbiddenException();
    return id;
  }

  async provision(ctx: RequestContext, input: unknown) {
    const issuerUserId = await this.management(ctx);
    const parsed = provisionSchema.safeParse(input);
    if (!parsed.success)
      throw new BadRequestException("Invalid connection settings");
    const settings = parsed.data;
    const ownerUserId = settings.ownerUserId ?? issuerUserId;
    if (!(await this.channels(ctx)).includes(settings.channelId))
      throw new ForbiddenException();
    const owner = await this.owner(ownerUserId);
    const expiresAt = new Date(Date.now() + settings.expiresInDays * 86400000);
    const candidate = { ...settings, expiresAt, revokedAt: null };
    const available = effectiveScopes(
      candidate,
      owner,
      this.options.allowedChannelIds,
    );
    if (
      available.length !== settings.scopes.length ||
      !(await this.db.rawConnection
        .getRepository(Channel)
        .existsBy({ id: settings.channelId }))
    )
      throw new ForbiddenException();
    const repo = this.db.rawConnection.getRepository(McpConnection);
    if ((await repo.countBy({ ownerUserId, revokedAt: IsNull() })) >= 100) {
      throw new BadRequestException(
        "Revoke existing connections first (limit 100)",
      );
    }
    const { token, digest } = newToken();
    const connection = repo.create({
      id: randomUUID(),
      name: settings.name,
      ownerUserId,
      issuerUserId,
      channelId: settings.channelId,
      scopes: [...new Set(settings.scopes)],
      tokenHash: digest,
      createdAt: new Date(),
      expiresAt,
      revokedAt: null,
    });
    await this.db.rawConnection.transaction(async (manager) => {
      await manager.save(McpConnection, connection);
      await this.audit(connection.id, "connection.create", "ok", manager);
    });
    return { connection: this.publicConnection(connection), token };
  }

  publicConnection(connection: McpConnection) {
    return {
      id: connection.id,
      name: connection.name,
      ownerUserId: connection.ownerUserId,
      issuerUserId: connection.issuerUserId ?? connection.ownerUserId,
      channelId: connection.channelId,
      scopes: connection.scopes,
      createdAt: connection.createdAt,
      expiresAt: connection.expiresAt,
      revokedAt: connection.revokedAt,
    };
  }

  async list(ctx: RequestContext, offset: number) {
    await this.management(ctx);
    const channelIds = await this.channels(ctx);
    const connections = await this.db.rawConnection
      .getRepository(McpConnection)
      .find({
        where: { channelId: In(channelIds) },
        order: { createdAt: "DESC", id: "DESC" },
        skip: offset,
        take: 50,
      });
    return connections.map((connection) => this.publicConnection(connection));
  }

  async revoke(ctx: RequestContext, id: string) {
    await this.management(ctx);
    const repo = this.db.rawConnection.getRepository(McpConnection);
    const connection = await repo.findOneBy({ id });
    if (
      !connection ||
      !(await this.channels(ctx)).includes(connection.channelId)
    )
      throw new ForbiddenException();
    await repo.update({ id }, { revokedAt: new Date() });
    await this.audit(id, "connection.revoke", "ok");
    return { ok: true };
  }

  async activity(ctx: RequestContext, id: string, offset: number) {
    await this.management(ctx);
    if (
      !(await this.db.rawConnection
        .getRepository(McpConnection)
        .existsBy({ id, channelId: In(await this.channels(ctx)) }))
    )
      throw new ForbiddenException();
    return this.db.rawConnection.getRepository(McpActivity).find({
      where: { connectionId: id },
      order: { createdAt: "DESC", id: "DESC" },
      take: 50,
      skip: offset,
    });
  }

  async recipients(ctx: RequestContext) {
    await this.management(ctx);
    const administrators = await this.db.rawConnection
      .getRepository(Administrator)
      .find({
        where: { deletedAt: IsNull() },
        relations: { user: { roles: { channels: true } } },
        order: { id: "ASC" },
        take: 201,
      });
    const channelIds = await this.channels(ctx);
    return {
      items: administrators
        .filter(
          (admin) => admin.user && !admin.user.deletedAt && admin.user.verified,
        )
        .map((admin) => ({
          userId: String(admin.user.id),
          label:
            `${admin.firstName ?? ""} ${admin.lastName ?? ""}`.trim() ||
            String(admin.user.id),
          channels: channelIds
            .map((channelId) => ({
              channelId,
              scopes: effectiveScopes(
                {
                  channelId,
                  scopes: [
                    "sales:read",
                    "orders:read",
                    "catalog:read",
                    "diagnostics:read",
                  ],
                  expiresAt: new Date(Date.now() + 60000),
                  revokedAt: null,
                },
                {
                  active: true,
                  roles: admin.user.roles.map((role) => ({
                    permissions: role.permissions,
                    channelIds: role.channels.map((channel) =>
                      String(channel.id),
                    ),
                  })),
                },
                this.options.allowedChannelIds,
              ),
            }))
            .filter((channel) => channel.scopes.length),
        }))
        .filter((admin) => admin.channels.length)
        .slice(0, 200),
      truncated: administrators.length > 200,
    };
  }

  async channelLabels(ctx: RequestContext) {
    return (
      await this.db.rawConnection
        .getRepository(Channel)
        .findBy({ id: In(await this.channels(ctx)) })
    ).map((channel) => ({
      id: String(channel.id),
      name: channel.code ?? String(channel.id),
    }));
  }

  async channels(ctx: RequestContext) {
    const ownerUserId = await this.management(ctx);
    const owner = await this.owner(ownerUserId);
    return this.options.allowedChannelIds.filter((channelId) =>
      owner.roles.some(
        (role) =>
          role.channelIds.includes(channelId) &&
          role.permissions.includes(Permission.SuperAdmin),
      ),
    );
  }

  async audit(
    connectionId: string,
    action: string,
    outcome: "ok" | "denied" | "error",
    manager: EntityManager = this.db.rawConnection.manager,
  ) {
    await manager.getRepository(McpActivity).insert({
      id: randomUUID(),
      connectionId,
      action,
      outcome,
      createdAt: new Date(),
    });
  }
}

export function parseOffset(value: unknown): number {
  const parsed = z.coerce
    .number()
    .int()
    .min(0)
    .max(10000)
    .safeParse(value ?? 0);
  if (!parsed.success) throw new BadRequestException("Invalid offset");
  return parsed.data;
}
