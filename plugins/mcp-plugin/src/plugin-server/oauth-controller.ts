import {
  All,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { Allow, Ctx, Permission, RequestContext } from "@deenruv/core";
import type { Request, Response } from "express";
import { URL } from "node:url";
import { Router, urlencoded } from "express";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import { McpOAuthProvider } from "./oauth-provider.js";
import { MCP_OPTIONS, type McpPluginOptions } from "./options.js";

@Controller()
export class McpOAuthController {
  private readonly authorize;
  private readonly token;
  private readonly revoke;
  constructor(
    private readonly provider: McpOAuthProvider,
    @Inject(MCP_OPTIONS) private readonly options: McpPluginOptions,
  ) {
    this.authorize = Router().use(
      "/mcp/oauth/authorize",
      urlencoded({ extended: false, limit: "16kb" }),
      (req, res, next) => {
        // SDK native-app loopback port relaxation is deliberately not our policy.
        const input = (req.method === "POST" ? req.body : req.query) ?? {};
        const client =
          typeof input.client_id === "string"
            ? provider.clientsStore.getClient(input.client_id)
            : undefined;
        if (
          !client ||
          (input.redirect_uri !== undefined &&
            (typeof input.redirect_uri !== "string" ||
              !client.redirect_uris.includes(input.redirect_uri)))
        ) {
          res.status(400).json({ error: "invalid_request" });
          return;
        }
        next();
      },
      authorizationHandler({ provider }),
    );
    this.token = Router().use(
      "/mcp/oauth/token",
      urlencoded({ extended: false, limit: "16kb" }),
      (req, res, next) => {
        if (
          req.body?.grant_type === "authorization_code" &&
          (typeof req.body.code_verifier !== "string" ||
            !/^[A-Za-z0-9._~-]{43,128}$/.test(req.body.code_verifier))
        ) {
          res.status(400).json({ error: "invalid_request" });
          return;
        }
        next();
      },
      tokenHandler({ provider }),
    );
    this.revoke = Router().use(
      "/mcp/oauth/revoke",
      revocationHandler({ provider }),
    );
  }
  private allowed(req: Request, res: Response, consent = false) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const origin = new URL(this.options.publicUrl);
    const origins = [
      origin.origin,
      ...(this.options.adminOrigins ?? []).map(
        (value) => new URL(value).origin,
      ),
    ];
    if (
      !this.options.oauth ||
      req.headers.host !== origin.host ||
      (consent &&
        ((req.method === "POST" && !req.headers.origin) ||
          (req.headers.origin && !origins.includes(req.headers.origin))))
    ) {
      res.status(403).json({ error: "Request not allowed" });
      return false;
    }
    return true;
  }
  @Allow(Permission.Public)
  @Get(".well-known/oauth-protected-resource/mcp")
  resource(@Req() req: Request, @Res() res: Response) {
    if (this.allowed(req, res))
      res.json({
        resource: this.provider.resource,
        authorization_servers: [new URL(this.options.publicUrl).href],
        scopes_supported: ["catalog:read"],
      });
  }
  @Allow(Permission.Public)
  @Get(".well-known/oauth-authorization-server")
  metadata(@Req() req: Request, @Res() res: Response) {
    if (!this.allowed(req, res)) return;
    const base = `${new URL(this.options.publicUrl).origin}/mcp/oauth`;
    res.json({
      issuer: new URL(this.options.publicUrl).href,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      revocation_endpoint: `${base}/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: [
        "sales:read",
        "orders:read",
        "catalog:read",
        "diagnostics:read",
      ],
    });
  }
  @Allow(Permission.Public)
  @All("mcp/oauth/authorize")
  async authorization(@Req() req: Request, @Res() res: Response) {
    if (this.allowed(req, res))
      await this.authorize(req, res, () => res.status(404).end());
  }
  @Allow(Permission.Public)
  @All("mcp/oauth/token")
  async exchange(@Req() req: Request, @Res() res: Response) {
    if (this.allowed(req, res))
      await this.token(req, res, () => res.status(404).end());
  }
  @Allow(Permission.Public)
  @All("mcp/oauth/revoke")
  async revocation(@Req() req: Request, @Res() res: Response) {
    if (this.allowed(req, res))
      await this.revoke(req, res, () => res.status(404).end());
  }
  @Allow(Permission.Authenticated)
  @Get("mcp/oauth/requests/:handle")
  async consent(
    @Ctx() ctx: RequestContext,
    @Param("handle") handle: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (this.allowed(req, res, true))
      res.json(await this.provider.consent(ctx, handle, req));
  }
  @Allow(Permission.Authenticated)
  @Post("mcp/oauth/requests/:handle")
  async decision(
    @Ctx() ctx: RequestContext,
    @Param("handle") handle: string,
    @Body() input: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (this.allowed(req, res, true))
      res.json(await this.provider.decide(ctx, handle, req, input));
  }
}
