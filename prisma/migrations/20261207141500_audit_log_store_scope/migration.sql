-- 审计日志增加门店归属字段，用于门店级隔离查询。
--
-- 设计取舍：
--  1. 不建外键：audit_logs 上有不可变触发器（reject_ledger_mutation），
--     ON DELETE SET NULL 会被拦截导致删除门店失败。store_id 仅作归属标记。
--  2. 不回填历史数据：同一触发器禁止 UPDATE 既有日志。历史记录 store_id 为 NULL，
--     查询端对 NULL 记录回退到「仅操作者本人可见」，不会泄露跨门店信息。
--  3. 新写入的日志由 writeAudit 从 detail.storeId 或显式 storeId 参数自动填充。

ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "store_id" UUID;

CREATE INDEX IF NOT EXISTS "audit_logs_store_id_created_at_idx"
  ON "audit_logs"("store_id", "created_at");
