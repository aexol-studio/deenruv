import { DeenruvPlugin, PluginCommonModule } from "@deenruv/core";
import {
  RequestMethod,
  type MiddlewareConsumer,
  type NestModule,
} from "@nestjs/common";
import {
  McpConnection,
  McpActivity,
  McpOAuthRequest,
  McpOAuthToken,
} from "./entities.js";
import { McpOAuthProvider } from "./oauth-provider.js";
import { McpOAuthController } from "./oauth-controller.js";
import { McpConnectionService } from "./connection.service.js";
import { McpBusinessService } from "./business.service.js";
import { McpController } from "./controller.js";
import { McpAdminSessionMiddleware } from "./admin-session.middleware.js";
import {
  MCP_OPTIONS,
  validateOptions,
  type McpPluginOptions,
} from "./options.js";

@DeenruvPlugin({
  compatibility: "^1.0.0",
  imports: [PluginCommonModule],
  entities: [McpConnection, McpActivity, McpOAuthRequest, McpOAuthToken],
  controllers: [McpController, McpOAuthController],
  providers: [
    McpConnectionService,
    McpBusinessService,
    McpOAuthProvider,
    {
      provide: MCP_OPTIONS,
      useFactory: () => {
        if (!McpPlugin.options)
          throw new Error("Configure McpPlugin.init before bootstrap");
        return McpPlugin.options;
      },
    },
  ],
})
export class McpPlugin implements NestModule {
  private static options: McpPluginOptions | undefined;
  static init(options: McpPluginOptions) {
    this.options = validateOptions(options);
    return this;
  }
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(McpAdminSessionMiddleware)
      .forRoutes(
        { path: "mcp/connections", method: RequestMethod.ALL },
        { path: "mcp/connections/*", method: RequestMethod.ALL },
        { path: "mcp/oauth/requests/*", method: RequestMethod.ALL },
      );
  }
}
export type { McpPluginOptions } from "./options.js";
export type { McpScope } from "./policy.js";
export { McpConnection, McpActivity } from "./entities.js";
export { CreateMcpTables1794820000000 } from "./migration.js";
export { AddMcpOAuth1794820001000 } from "./oauth-migration.js";
export { McpOAuthRequest, McpOAuthToken } from "./entities.js";
