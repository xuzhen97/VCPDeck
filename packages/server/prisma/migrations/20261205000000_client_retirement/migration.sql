-- ADR-0070: Client retirement lifecycle（expand-only：全部为可空列 + 新索引，零数据改写）
-- 退役瞬间 retiredName = name ?? hostname，并将 name 置为 NULL——
-- SQLite 的 UNIQUE 索引允许多个 NULL，从而立刻释放全局唯一别名（新装机器可复用原名，不再加 _1 后缀）。
-- 活跃视图统一按 retiredAt IS NULL 过滤；历史记录（Job/Feature/Release 等）通过 retiredName 快照保持可读。
ALTER TABLE "Client" ADD COLUMN "retiredAt" DATETIME;
ALTER TABLE "Client" ADD COLUMN "retiredName" TEXT;
ALTER TABLE "Client" ADD COLUMN "retiredByName" TEXT;
ALTER TABLE "Client" ADD COLUMN "retireReason" TEXT;

-- 两条高频查询路径：退役视图（retiredAt 非空）与活跃在线/离线收敛（retiredAt = NULL AND online）
CREATE INDEX "Client_retiredAt_online_idx" ON "Client"("retiredAt", "online");
