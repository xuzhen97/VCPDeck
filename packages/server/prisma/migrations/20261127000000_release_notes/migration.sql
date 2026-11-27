-- AddColumn: Release.notes & ReleaseUploadSession.notes
-- 记录每次发版的变更内容说明（expand-only，旧版读取可安全忽略）。
ALTER TABLE "Release" ADD COLUMN "notes" TEXT;
ALTER TABLE "ReleaseUploadSession" ADD COLUMN "notes" TEXT;
