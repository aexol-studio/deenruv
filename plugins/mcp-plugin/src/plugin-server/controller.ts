import { URL } from "node:url";
import {
  All,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  ForbiddenException,
  Inject,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { Allow, Ctx, Permission, RequestContext } from "@deenruv/core";
import { McpConnectionService, parseOffset } from "./connection.service.js";
import { McpBusinessService } from "./business.service.js";
import { createMcpEndpoint } from "./transport.js";
import { MCP_OPTIONS, type McpPluginOptions } from "./options.js";
import { McpOAuthProvider } from "./oauth-provider.js";

@Controller("mcp")
export class McpController {
  private readonly endpoint: ReturnType<typeof createMcpEndpoint>;
  constructor(
    private readonly connections: McpConnectionService,
    business: McpBusinessService,
    oauth: McpOAuthProvider,
    @Inject(MCP_OPTIONS) private readonly options: McpPluginOptions,
  ) {
    this.endpoint = createMcpEndpoint(options, {
      authenticate: (token) =>
        token.startsWith("dmoa_") && options.oauth
          ? oauth.authenticate(token)
          : connections.authenticate(token),
      audit: (id, action, outcome) => connections.audit(id, action, outcome),
      business,
    });
  }

  private managementRequest(req: Request, res: Response, mutation = false) {
    res.setHeader("Cache-Control", "no-store");
    const origins = [
      new URL(this.options.publicUrl).origin,
      ...(this.options.adminOrigins ?? []).map((url) => new URL(url).origin),
    ];
    if (
      req.headers.host !== new URL(this.options.publicUrl).host ||
      (req.headers.origin && !origins.includes(req.headers.origin)) ||
      (mutation && !req.headers.origin)
    )
      throw new ForbiddenException();
  }

  @Allow(Permission.SuperAdmin)
  @Get("connections")
  async list(
    @Ctx() ctx: RequestContext,
    @Query("offset") offset: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.managementRequest(req, res);
    res.json({
      items: await this.connections.list(ctx, parseOffset(offset)),
      channelIds: await this.connections.channels(ctx),
      channels: await this.connections.channelLabels(ctx),
      recipients: await this.connections.recipients(ctx),
      oauthEnabled: !!this.options.oauth,
    });
  }

  @Allow(Permission.SuperAdmin)
  @Post("connections")
  async create(
    @Ctx() ctx: RequestContext,
    @Body() input: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.managementRequest(req, res, true);
    res.json(await this.connections.provision(ctx, input));
  }

  @Allow(Permission.SuperAdmin)
  @Post("connections/:id/revoke")
  async revoke(
    @Ctx() ctx: RequestContext,
    @Param("id") id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.managementRequest(req, res, true);
    res.json(await this.connections.revoke(ctx, id));
  }

  @Allow(Permission.SuperAdmin)
  @Get("connections/:id/activity")
  async activity(
    @Ctx() ctx: RequestContext,
    @Param("id") id: string,
    @Query("offset") offset: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.managementRequest(req, res);
    res.json(await this.connections.activity(ctx, id, parseOffset(offset)));
  }

  @Allow(Permission.Public)
  @All("")
  async protocol(@Req() req: Request, @Res() res: Response) {
    await this.endpoint(req, res);
  }
}
