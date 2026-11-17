import { randomBytes, randomUUID } from "node:crypto";
import { URL } from "node:url";
import {
  Inject,
  Injectable,
  ForbiddenException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  Channel,
  TransactionalConnection,
  RequestContext,
} from "@deenruv/core";
import { In, IsNull, type EntityManager } from "typeorm";
import type { Request, Response } from "express";
import type {
  OAuthServerProvider,
  AuthorizationParams,
} from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type {
  OAuthClientInformationFull,
  OAuthTokens,
  OAuthTokenRevocationRequest,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import {
  InvalidGrantError,
  InvalidRequestError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { z } from "zod";
import { McpConnection, McpOAuthRequest, McpOAuthToken } from "./entities.js";
import { McpConnectionService } from "./connection.service.js";
import { MCP_OPTIONS, type McpPluginOptions } from "./options.js";
import { effectiveScopes, newToken, scopes, tokenDigest } from "./policy.js";

function secret(prefix: string) {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}
function cookieName(id: string) {
  return `dmcp_oauth_${id.slice(0, 16)}`;
}
function cookie(req: Request, id: string) {
  return (
    req.headers.cookie
      ?.split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith(`${cookieName(id)}=`))
      ?.split("=")[1] ?? ""
  );
}

@Injectable()
export class McpOAuthProvider implements OAuthServerProvider {
  constructor(
    @Inject(TransactionalConnection)
    private readonly db: Pick<TransactionalConnection, "rawConnection">,
    private readonly connections: McpConnectionService,
    @Inject(MCP_OPTIONS) private readonly options: McpPluginOptions,
  ) {}

  get resource() {
    return new URL("/mcp", this.options.publicUrl).href;
  }
  get clientsStore() {
    return {
      getClient: (id: string): OAuthClientInformationFull | undefined => {
        const client = this.options.oauth?.clients.find(
          (entry) => entry.clientId === id,
        );
        return client
          ? {
              client_id: client.clientId,
              client_name: client.name,
              redirect_uris: client.redirectUris,
              token_endpoint_auth_method: "none",
              grant_types: ["authorization_code", "refresh_token"],
              response_types: ["code"],
            }
          : undefined;
      },
    };
  }

  async authorize(
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    res: Response,
  ) {
    const config = this.options.oauth;
    if (
      !config ||
      params.resource?.href !== this.resource ||
      !client.redirect_uris.includes(params.redirectUri) ||
      !/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge) ||
      (params.state?.length ?? 0) > 1024 ||
      !params.scopes?.length ||
      params.scopes.some(
        (scope) => !scopes.includes(scope as (typeof scopes)[number]),
      )
    )
      throw new InvalidRequestError("Invalid authorization request");
    const repo = this.db.rawConnection.getRepository(McpOAuthRequest);
    if ((await repo.count()) >= 10000)
      throw new InvalidRequestError("Authorization capacity exceeded");
    const handle = secret("dmor");
    const browser = secret("dmob");
    const id = tokenDigest(handle);
    await repo.insert({
      id,
      expiresAt: new Date(Date.now() + 600000),
      ownerUserId: null,
      codeHash: null,
      connectionId: null,
      consumedAt: null,
      data: {
        clientId: client.client_id,
        redirectUri: params.redirectUri,
        resource: this.resource,
        scopes: [...new Set(params.scopes)] as (typeof scopes)[number][],
        state: params.state,
        challenge: params.codeChallenge,
        browserHash: tokenDigest(browser),
      },
    });
    res.cookie(cookieName(id), browser, {
      httpOnly: true,
      secure: new URL(this.resource).protocol === "https:",
      sameSite: "lax",
      path: "/mcp/oauth",
      maxAge: 600000,
    });
    const target = new URL(config.consentUrl);
    target.searchParams.set("oauth_request", handle);
    res.redirect(302, target.href);
  }

  private async pending(ctx: RequestContext, handle: string, req: Request) {
    if (!ctx.activeUserId || !/^dmor_[A-Za-z0-9_-]{43}$/.test(handle))
      throw new ForbiddenException();
    const id = tokenDigest(handle);
    const row = await this.db.rawConnection
      .getRepository(McpOAuthRequest)
      .findOneBy({ id });
    if (
      !row ||
      row.expiresAt <= new Date() ||
      row.codeHash ||
      row.consumedAt ||
      row.data.browserHash !== tokenDigest(cookie(req, id)) ||
      (row.ownerUserId && row.ownerUserId !== String(ctx.activeUserId)) ||
      !(await this.connections.owner(String(ctx.activeUserId))).active
    )
      throw new ForbiddenException();
    return row;
  }

  async consent(ctx: RequestContext, handle: string, req: Request) {
    const row = await this.pending(ctx, handle, req);
    const repo = this.db.rawConnection.getRepository(McpOAuthRequest);
    await repo.update(
      { id: row.id, ownerUserId: IsNull() },
      { ownerUserId: String(ctx.activeUserId) },
    );
    const claimed = await repo.findOneByOrFail({ id: row.id });
    if (claimed.ownerUserId !== String(ctx.activeUserId))
      throw new ForbiddenException();
    const owner = await this.connections.owner(String(ctx.activeUserId));
    const channelIds = this.options.allowedChannelIds.filter(
      (channelId) =>
        effectiveScopes(
          {
            channelId,
            scopes: row.data.scopes,
            expiresAt: row.expiresAt,
            revokedAt: null,
          },
          owner,
          this.options.allowedChannelIds,
        ).length === row.data.scopes.length,
    );
    const channels = channelIds.length
      ? await this.db.rawConnection.getRepository(Channel).find({
          where: { id: In(channelIds) },
          select: { id: true, code: true },
        })
      : [];
    return {
      client: this.clientsStore.getClient(row.data.clientId)?.client_name,
      scopes: row.data.scopes,
      csrf: tokenDigest(`${cookie(req, row.id)}:${handle}`),
      channelIds,
      channels: channels.map(({ id, code }) => ({
        id: String(id),
        name: code,
      })),
    };
  }

  async decide(
    ctx: RequestContext,
    handle: string,
    req: Request,
    input: unknown,
  ) {
    const row = await this.pending(ctx, handle, req);
    const parsed = z
      .object({
        approve: z.boolean(),
        csrf: z.string().length(64),
        channelId: z.string().min(1).max(64),
      })
      .strict()
      .safeParse(input);
    if (
      !parsed.success ||
      row.ownerUserId !== String(ctx.activeUserId) ||
      parsed.data.csrf !== tokenDigest(`${cookie(req, row.id)}:${handle}`)
    )
      throw new ForbiddenException();
    const target = new URL(row.data.redirectUri);
    if (row.data.state !== undefined)
      target.searchParams.set("state", row.data.state);
    if (!parsed.data.approve) {
      const result = await this.db.rawConnection
        .getRepository(McpOAuthRequest)
        .update(
          { id: row.id, consumedAt: IsNull(), codeHash: IsNull() },
          { consumedAt: new Date() },
        );
      if (!result.affected) throw new ForbiddenException();
      target.searchParams.set("error", "access_denied");
      return { redirect: target.href };
    }
    const owner = await this.connections.owner(String(ctx.activeUserId));
    if (
      effectiveScopes(
        {
          channelId: parsed.data.channelId,
          scopes: row.data.scopes,
          expiresAt: row.expiresAt,
          revokedAt: null,
        },
        owner,
        this.options.allowedChannelIds,
      ).length !== row.data.scopes.length
    )
      throw new ForbiddenException();
    const code = secret("dmoc");
    await this.db.rawConnection.transaction(async (manager) => {
      if (
        (await manager.countBy(McpConnection, {
          ownerUserId: String(ctx.activeUserId),
          revokedAt: IsNull(),
        })) >= 100
      )
        throw new InvalidRequestError("Revoke existing connections first");
      const connection = manager.create(McpConnection, {
        id: randomUUID(),
        name:
          this.clientsStore.getClient(row.data.clientId)?.client_name ??
          "OAuth",
        ownerUserId: String(ctx.activeUserId),
        issuerUserId: String(ctx.activeUserId),
        channelId: parsed.data.channelId,
        scopes: row.data.scopes,
        tokenHash: newToken().digest,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 86400000),
        revokedAt: null,
      });
      await this.connections.access(connection);
      const result = await manager.update(
        McpOAuthRequest,
        { id: row.id, codeHash: IsNull(), consumedAt: IsNull() },
        {
          codeHash: tokenDigest(code),
          connectionId: connection.id,
          expiresAt: new Date(Date.now() + 60000),
        },
      );
      if (!result.affected) throw new ForbiddenException();
      await manager.save(connection);
      await this.connections.audit(
        connection.id,
        "oauth.consent",
        "ok",
        manager,
      );
    });
    target.searchParams.set("code", code);
    return { redirect: target.href };
  }

  private async code(client: OAuthClientInformationFull, code: string) {
    if (!/^dmoc_[A-Za-z0-9_-]{43}$/.test(code))
      throw new InvalidGrantError("Invalid grant");
    const row = await this.db.rawConnection
      .getRepository(McpOAuthRequest)
      .findOneBy({ codeHash: tokenDigest(code) });
    if (
      !row ||
      row.consumedAt ||
      row.expiresAt <= new Date() ||
      row.data.clientId !== client.client_id
    )
      throw new InvalidGrantError("Invalid grant");
    return row;
  }
  async challengeForAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
  ) {
    return (await this.code(client, code)).data.challenge;
  }
  private async grantAccess(connection: McpConnection | null) {
    if (!connection) throw new InvalidGrantError("Invalid grant");
    try {
      return await this.connections.access(connection);
    } catch (error) {
      if (error instanceof UnauthorizedException)
        throw new InvalidGrantError("Invalid grant");
      throw error;
    }
  }
  private async issue(
    manager: EntityManager,
    connectionId: string,
    clientId: string,
    maximumScopes?: string[],
  ): Promise<OAuthTokens> {
    const access = await this.grantAccess(
      await manager.findOneBy(McpConnection, { id: connectionId }),
    );
    const connection = access.connection;
    const granted = access.scopes.filter(
      (scope) => !maximumScopes || maximumScopes.includes(scope),
    );
    if (!granted.length) throw new InvalidGrantError("Invalid grant");
    const accessToken = secret("dmoa"),
      refreshToken = secret("dmof");
    const expiry = Math.min(
      Date.now() + 600000,
      connection.expiresAt.getTime(),
    );
    await manager.insert(McpOAuthToken, [
      {
        id: tokenDigest(accessToken),
        connectionId,
        clientId,
        resource: this.resource,
        scopes: granted,
        kind: "access",
        expiresAt: new Date(expiry),
        consumedAt: null,
      },
      {
        id: tokenDigest(refreshToken),
        connectionId,
        clientId,
        resource: this.resource,
        scopes: granted,
        kind: "refresh",
        expiresAt: connection.expiresAt,
        consumedAt: null,
      },
    ]);
    await this.connections.audit(connectionId, "oauth.issue", "ok", manager);
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: Math.max(0, Math.floor((expiry - Date.now()) / 1000)),
      refresh_token: refreshToken,
      scope: granted.join(" "),
    };
  }
  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
    _verifier?: string,
    redirectUri?: string,
    resource?: URL,
  ) {
    const row = await this.code(client, code);
    if (
      resource?.href !== this.resource ||
      row.data.resource !== this.resource ||
      redirectUri !== row.data.redirectUri ||
      !row.connectionId
    )
      throw new InvalidGrantError("Invalid grant");
    return this.db.rawConnection.transaction(async (manager) => {
      const result = await manager.update(
        McpOAuthRequest,
        { id: row.id, consumedAt: IsNull() },
        { consumedAt: new Date() },
      );
      if (!result.affected) throw new InvalidGrantError("Invalid grant");
      return this.issue(manager, row.connectionId!, client.client_id);
    });
  }
  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    token: string,
    requested?: string[],
    resource?: URL,
  ) {
    if (
      resource?.href !== this.resource ||
      !/^dmof_[A-Za-z0-9_-]{43}$/.test(token)
    )
      throw new InvalidGrantError("Invalid grant");
    const repo = this.db.rawConnection.getRepository(McpOAuthToken);
    const row = await repo.findOneBy({
      id: tokenDigest(token),
      clientId: client.client_id,
      kind: "refresh",
      resource: this.resource,
    });
    if (!row || row.expiresAt <= new Date())
      throw new InvalidGrantError("Invalid grant");
    if (row.consumedAt) {
      await this.db.rawConnection
        .getRepository(McpConnection)
        .update({ id: row.connectionId }, { revokedAt: new Date() });
      throw new InvalidGrantError("Invalid grant");
    }
    const connection = await this.db.rawConnection
      .getRepository(McpConnection)
      .findOneBy({ id: row.connectionId });
    const access = await this.grantAccess(connection);
    if (
      requested &&
      (!requested.length ||
        requested.some(
          (scope) =>
            !access.scopes.includes(scope as (typeof scopes)[number]) ||
            !row.scopes.includes(scope as (typeof scopes)[number]),
        ))
    )
      throw new InvalidGrantError("Scope changes require consent");
    const result = await this.db.rawConnection.transaction(async (manager) => {
      const consumed = await manager.update(
        McpOAuthToken,
        { id: row.id, consumedAt: IsNull() },
        { consumedAt: new Date() },
      );
      return consumed.affected
        ? this.issue(
            manager,
            row.connectionId,
            client.client_id,
            requested ?? row.scopes,
          )
        : null;
    });
    if (!result) {
      await this.db.rawConnection
        .getRepository(McpConnection)
        .update({ id: row.connectionId }, { revokedAt: new Date() });
      throw new InvalidGrantError("Invalid grant");
    }
    return result;
  }
  async authenticate(token: string) {
    if (!/^dmoa_[A-Za-z0-9_-]{43}$/.test(token))
      throw new InvalidTokenError("Invalid token");
    const row = await this.db.rawConnection
      .getRepository(McpOAuthToken)
      .findOneBy({
        id: tokenDigest(token),
        kind: "access",
        resource: this.resource,
      });
    if (
      !row ||
      row.expiresAt <= new Date() ||
      row.consumedAt ||
      !this.clientsStore.getClient(row.clientId)
    )
      throw new InvalidTokenError("Invalid token");
    const connection = await this.db.rawConnection
      .getRepository(McpConnection)
      .findOneByOrFail({ id: row.connectionId });
    const access = await this.connections.access(connection);
    const granted = access.scopes.filter((scope) => row.scopes.includes(scope));
    if (!granted.length) throw new InvalidTokenError("Invalid token");
    return { connection, scopes: granted, credential: row };
  }
  async verifyAccessToken(token: string) {
    const access = await this.authenticate(token);
    return {
      token,
      clientId: access.credential.clientId,
      scopes: access.scopes,
      expiresAt: Math.floor(access.credential.expiresAt.getTime() / 1000),
      resource: new URL(this.resource),
    };
  }
  async revokeToken(
    client: OAuthClientInformationFull,
    request: OAuthTokenRevocationRequest,
  ) {
    const row = await this.db.rawConnection
      .getRepository(McpOAuthToken)
      .findOneBy({
        id: tokenDigest(request.token),
        clientId: client.client_id,
      });
    if (!row) return;
    await this.db.rawConnection
      .getRepository(McpConnection)
      .update({ id: row.connectionId }, { revokedAt: new Date() });
    await this.connections.audit(row.connectionId, "oauth.revoke", "ok");
  }
}
