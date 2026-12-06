import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as bcrypt from "bcryptjs";
import {
  type ActorContext,
  AuthTokenErrorCode,
  type CreateTokenResponse,
  type RevealTokenResponse,
  type TokenInfo,
} from "@vcpdeck/shared";
import {
  AuthTokenCustodyError,
  decryptAuthToken,
  encryptAuthToken,
  ensureAuthTokenKey,
  isExplicitAuthTokenKey,
  readAuthTokenKey,
  resolveAuthTokenKeyPath,
} from "./token-secret-custody.js";

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

function generateToken(): string {
  return "vcp_" + randomBytes(32).toString("hex");
}

const SESSION_TTL = parseInt(process.env.VCPDECK_SESSION_TTL_SECONDS || "604800", 10);

@Injectable()
export class AuthService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async login(username: string, password: string) {
    const identity = await this.prisma.identity.findUnique({ where: { username } });
    if (!identity) {
      throw new Error("AUTH_INVALID");
    }
    if (identity.disabledAt) {
      throw new Error("IDENTITY_DISABLED");
    }
    const valid = await bcrypt.compare(password, identity.passwordHash);
    if (!valid) {
      throw new Error("AUTH_INVALID");
    }

    const sessionToken = await this.createSessionForIdentity(identity.id);

    return {
      sessionToken,
      identity: {
        id: identity.id,
        username: identity.username,
        displayName: identity.displayName,
        isAdmin: identity.isAdmin,
      },
    };
  }

  /** 为已验证通过的 Identity 颁发 Web Session Cookie 原文并持久化 SHA-256 摘要。 */
  async createSessionForIdentity(identityId: string): Promise<string> {
    const sessionToken = randomBytes(32).toString("hex");
    await this.prisma.authSession.create({
      data: {
        id: randomUUID(),
        identityId,
        sessionHash: sha256(sessionToken),
        expiresAt: new Date(Date.now() + SESSION_TTL * 1000),
      },
    });
    return sessionToken;
  }

  async logout(actor: ActorContext) {
    if (actor.sessionId) {
      await this.prisma.authSession.update({
        where: { id: actor.sessionId },
        data: { revokedAt: new Date() },
      });
    }
  }

  async getMe(actor: ActorContext) {
    const identity = await this.prisma.identity.findUnique({ where: { id: actor.identityId } });
    if (!identity) throw new Error("AUTH_INVALID");
    return {
      id: identity.id,
      username: identity.username,
      displayName: identity.displayName,
      isAdmin: identity.isAdmin,
      disabledAt: identity.disabledAt?.toISOString() ?? null,
      createdAt: identity.createdAt.toISOString(),
    };
  }

  async updateMe(actor: ActorContext, data: { username?: string; password?: string; currentPassword: string }) {
    const identity = await this.prisma.identity.findUnique({ where: { id: actor.identityId } });
    if (!identity) throw new Error("AUTH_INVALID");

    const valid = await bcrypt.compare(data.currentPassword, identity.passwordHash);
    if (!valid) {
      throw new Error("AUTH_INVALID");
    }

    const updateData: any = {};
    if (data.username) {
      const existing = await this.prisma.identity.findUnique({ where: { username: data.username } });
      if (existing && existing.id !== identity.id) {
        throw new Error("USERNAME_TAKEN");
      }
      updateData.username = data.username;
    }
    if (data.password) {
      updateData.passwordHash = await bcrypt.hash(data.password, 10);
    }

    if (Object.keys(updateData).length > 0) {
      await this.prisma.identity.update({ where: { id: actor.identityId }, data: updateData });
    }
  }

  async createToken(actor: ActorContext, label: string): Promise<CreateTokenResponse> {
    const token = generateToken();
    const id = randomUUID();
    const keyPath = resolveAuthTokenKeyPath();
    const rootKey = await ensureAuthTokenKey(keyPath, {
      explicit: isExplicitAuthTokenKey(),
    });
    const encryptedToken = encryptAuthToken(token, rootKey);
    await this.prisma.credential.create({
      data: {
        id,
        identityId: actor.identityId,
        label,
        tokenHash: sha256(token),
        encryptedToken,
      },
    });
    return { id, token, label };
  }

  async listTokens(actor: ActorContext): Promise<TokenInfo[]> {
    const creds = await this.prisma.credential.findMany({
      where: { identityId: actor.identityId },
      orderBy: { createdAt: "desc" },
    });
    return creds.map((c) => ({
      id: c.id,
      label: c.label,
      lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
      expiresAt: c.expiresAt?.toISOString() ?? null,
      revokedAt: c.revokedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      canReveal: Boolean(c.encryptedToken),
    }));
  }

  /**
   * 按需解密并返回 Token 明文（ADR-0072）。
   * 仅限本人 Web Cookie 会话（actor.source === "web"）调用；已撤销 Token 保留密文仍可查看。
   */
  async revealToken(actor: ActorContext, credentialId: string): Promise<RevealTokenResponse> {
    if (actor.source !== "web") {
      throw new AuthTokenCustodyError(
        AuthTokenErrorCode.SESSION_REQUIRED,
        "仅支持在 Web 登录会话中查看或复制已有 Token",
        403,
      );
    }
    const cred = await this.prisma.credential.findUnique({ where: { id: credentialId } });
    if (!cred || cred.identityId !== actor.identityId) {
      throw new AuthTokenCustodyError(
        AuthTokenErrorCode.NOT_FOUND,
        "Token 不存在",
        404,
      );
    }
    if (!cred.encryptedToken) {
      throw new AuthTokenCustodyError(
        AuthTokenErrorCode.NOT_REVEALABLE,
        "该 Token 为历史仅哈希记录，不支持查看",
        409,
      );
    }
    const rootKey = await readAuthTokenKey(resolveAuthTokenKeyPath());
    if (!rootKey) {
      throw new AuthTokenCustodyError(
        AuthTokenErrorCode.KEY_UNAVAILABLE,
        "Token 托管根密钥不可用",
        503,
      );
    }
    const token = decryptAuthToken(cred.encryptedToken, rootKey);
    return {
      id: cred.id,
      label: cred.label,
      token,
      revokedAt: cred.revokedAt?.toISOString() ?? null,
    };
  }

  async revokeToken(actor: ActorContext, credentialId: string) {
    const cred = await this.prisma.credential.findUnique({ where: { id: credentialId } });
    if (!cred || cred.identityId !== actor.identityId) {
      throw new Error("AUTH_INVALID");
    }
    await this.prisma.credential.update({
      where: { id: credentialId },
      data: { revokedAt: new Date() },
    });
  }
}
