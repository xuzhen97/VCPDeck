import { Injectable, Inject, type CanActivate, type ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PrismaService } from "../prisma/prisma.service.js";
import { IS_PUBLIC_KEY } from "./public.decorator.js";
import { createHash, randomUUID } from "node:crypto";
import type { ActorContext } from "@vcpdeck/shared";

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

const MCP_OAUTH_TOKEN_PREFIX = "vcp_oa_";
const MCP_RESOURCE_PATH_RE = /^\/api\/mcp\/([^/]+)$/;

function derivePublicOriginFromReq(req: any): string {
  const forwardedProto = req.headers?.["x-forwarded-proto"];
  const rawProto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  const proto =
    rawProto === "http" || rawProto === "https"
      ? rawProto
      : req.protocol === "https"
        ? "https"
        : "http";
  const forwardedHost = req.headers?.["x-forwarded-host"] ?? req.headers?.host;
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || "127.0.0.1:3001";
  return `${proto}://${host}`;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest();
    const res = httpCtx.getResponse();
    const actor = await this.resolveActor(req);
    if (!actor) {
      await this.maybeAttachMcpOAuthChallenge(req, res);
      throw new UnauthorizedException({
        statusCode: 401,
        code: "AUTH_REQUIRED",
        message: "Authentication required",
      });
    }
    req.actor = actor;
    return true;
  }

  private async maybeAttachMcpOAuthChallenge(req: any, res: any): Promise<void> {
    const path = typeof req?.path === "string" ? req.path : "";
    const match = MCP_RESOURCE_PATH_RE.exec(path);
    if (!match || match[1] === "oauth") return;
    const cfg = await (this.prisma as {
      mcpOAuthConfig?: { findUnique(args: unknown): Promise<{ enabled: boolean; publicOrigin: string | null } | null> };
    }).mcpOAuthConfig
      ?.findUnique({ where: { id: "default" } })
      .catch(() => null);
    if (!cfg?.enabled) return;
    const origin = cfg.publicOrigin || derivePublicOriginFromReq(req);
    res?.setHeader?.(
      "WWW-Authenticate",
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp/${encodeURIComponent(match[1])}"`,
    );
  }

  private async resolveActor(req: any): Promise<ActorContext | null> {
    // 1. Cookie session
    const sessionToken = req.cookies?.vcpdeck_session;
    if (sessionToken) {
      const hash = sha256(sessionToken);
      const session = await this.prisma.authSession.findUnique({ where: { sessionHash: hash } });
      if (session && !session.revokedAt && session.expiresAt > new Date()) {
        const identity = await this.prisma.identity.findUnique({ where: { id: session.identityId } });
        if (identity && !identity.disabledAt) {
          return {
            identityId: identity.id,
            displayName: identity.displayName,
            isAdmin: identity.isAdmin,
            credentialId: null,
            sessionId: session.id,
            source: "web",
            requestId: randomUUID(),
          };
        }
      }
    }

    // 2. Bearer token（原有 vcp_* 静态凭据与新增 vcp_oa_* 受限 MCP OAuth 令牌双轨并存）
    const auth = req.headers?.authorization;
    if (auth?.startsWith("Bearer ")) {
      const token = auth.slice(7);
      if (token.startsWith(MCP_OAUTH_TOKEN_PREFIX)) {
        return this.resolveMcpOAuthActor(req, token);
      }
      const hash = sha256(token);
      const cred = await this.prisma.credential.findUnique({ where: { tokenHash: hash } });
      if (cred && !cred.revokedAt && (!cred.expiresAt || cred.expiresAt > new Date())) {
        const identity = await this.prisma.identity.findUnique({ where: { id: cred.identityId } });
        if (identity && !identity.disabledAt) {
          return {
            identityId: identity.id,
            displayName: identity.displayName,
            isAdmin: identity.isAdmin,
            credentialId: cred.id,
            sessionId: null,
            source: "cli",
            requestId: randomUUID(),
          };
        }
      }
    }

    return null;
  }

  private async resolveMcpOAuthActor(
    req: any,
    token: string,
  ): Promise<ActorContext | null> {
    const path = typeof req?.path === "string" ? req.path : "";
    const match = MCP_RESOURCE_PATH_RE.exec(path);
    if (!match || match[1] === "oauth") return null;
    let targetProfile: string;
    try {
      targetProfile = decodeURIComponent(match[1]);
    } catch {
      return null;
    }

    const prismaOAuth = this.prisma as {
      mcpOAuthConfig?: { findUnique(args: unknown): Promise<{ enabled: boolean } | null> };
      mcpOAuthToken?: {
        findUnique(args: unknown): Promise<{
          id: string;
          identityId: string;
          profileSlug: string;
          accessExpiresAt: Date;
          revokedAt: Date | null;
        } | null>;
        update(args: unknown): Promise<unknown>;
      };
    };
    const cfg = await prismaOAuth.mcpOAuthConfig?.findUnique({ where: { id: "default" } }).catch(() => null);
    if (!cfg?.enabled) return null;

    const oauthRow = await prismaOAuth.mcpOAuthToken?.findUnique({
      where: { accessTokenHash: sha256(token) },
    });
    if (
      !oauthRow ||
      oauthRow.revokedAt ||
      oauthRow.accessExpiresAt <= new Date() ||
      oauthRow.profileSlug !== targetProfile
    ) {
      return null;
    }

    const identity = await this.prisma.identity.findUnique({
      where: { id: oauthRow.identityId },
    });
    if (!identity || identity.disabledAt) return null;

    void prismaOAuth.mcpOAuthToken
      ?.update({
        where: { id: oauthRow.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => {});

    return {
      identityId: identity.id,
      displayName: identity.displayName,
      isAdmin: identity.isAdmin,
      credentialId: null,
      sessionId: null,
      source: "mcp-oauth",
      oauthProfileSlug: oauthRow.profileSlug,
      requestId: randomUUID(),
    };
  }
}
