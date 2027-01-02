-- AddColumn: File 资源管理元数据（namespace / tags / note / pinned / updatedAt）
ALTER TABLE "File" ADD COLUMN "updatedAt" DATETIME;
UPDATE "File" SET "updatedAt" = "createdAt" WHERE "updatedAt" IS NULL;
ALTER TABLE "File" ADD COLUMN "namespace" TEXT NOT NULL DEFAULT 'default';
ALTER TABLE "File" ADD COLUMN "tags" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "File" ADD COLUMN "note" TEXT;
ALTER TABLE "File" ADD COLUMN "pinned" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "File_storageKind_status_createdAt_idx" ON "File"("storageKind", "status", "createdAt");
CREATE INDEX "File_storageKind_namespace_idx" ON "File"("storageKind", "namespace");
CREATE INDEX "File_expiresAt_idx" ON "File"("expiresAt");
