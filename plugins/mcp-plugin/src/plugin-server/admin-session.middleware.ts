import { Injectable, type NestMiddleware } from "@nestjs/common";
import { ConfigService } from "@deenruv/core";
import cookieSession from "cookie-session";

@Injectable()
export class McpAdminSessionMiddleware implements NestMiddleware {
  private readonly adminCookies: ReturnType<typeof cookieSession> | undefined;

  constructor(config: ConfigService) {
    const { tokenMethod, cookieOptions } = config.authOptions;
    const usesCookies =
      tokenMethod === "cookie" ||
      (Array.isArray(tokenMethod) && tokenMethod.includes("cookie"));
    if (usesCookies && typeof cookieOptions.name === "object") {
      // Bootstrap installs the shop parser globally. Reparse only management
      // routes with the configured admin cookie before the global AuthGuard.
      this.adminCookies = cookieSession({
        ...cookieOptions,
        name: cookieOptions.name.admin,
      });
    }
  }

  use(...args: Parameters<ReturnType<typeof cookieSession>>) {
    if (this.adminCookies) return this.adminCookies(...args);
    args[2]();
  }
}
