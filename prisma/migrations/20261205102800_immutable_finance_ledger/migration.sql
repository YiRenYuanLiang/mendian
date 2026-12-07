-- 财务流水：数据库层强制只增不改不删（应用层之外的第二道保护）
-- 需求书 5.11：财务数据必须能够追溯至原始业务单据；第七章：反向业务处理必须留痕。

CREATE TRIGGER finance_transactions_immutable
BEFORE UPDATE OR DELETE ON "finance_transactions"
FOR EACH ROW EXECUTE FUNCTION reject_ledger_mutation();
