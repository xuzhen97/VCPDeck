-- ADR-0072: 为新建访问 Token 增加服务端 AES-256-GCM 密文托管列（expand-only；历史仅哈希记录保持 NULL）
ALTER TABLE "Credential" ADD COLUMN "encryptedToken" TEXT;
