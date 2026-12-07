-- 库存流水与审计日志：数据库层强制只增不改不删（应用层之外的第二道保护）
-- 需求书第六章第 8 条：禁止直接删除已审核的关键业务数据；第七章：不得只改库存数量不留流水。

CREATE OR REPLACE FUNCTION reject_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION '% 属于只增不改的流水账，禁止 UPDATE/DELETE', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER inventory_transactions_immutable
BEFORE UPDATE OR DELETE ON "inventory_transactions"
FOR EACH ROW EXECUTE FUNCTION reject_ledger_mutation();

CREATE TRIGGER audit_logs_immutable
BEFORE UPDATE OR DELETE ON "audit_logs"
FOR EACH ROW EXECUTE FUNCTION reject_ledger_mutation();
