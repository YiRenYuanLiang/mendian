-- 测试门店费用流水可删：仅放行 VERIFY_SALES_ONLY 门店、EXPENSE 类别、
-- notes 带 TEST_ 前缀（验收脚本标记）的流水 DELETE；其余流水仍严格不可变。
--
-- 根因：验收每轮登记房租/工资/水电，流水只增不可删，导致测试门店经营利润
-- 持续失真、断言只能取「实际合计」而无法用固定金额校验。
--
-- 不能改公共函数 reject_ledger_mutation()：它同时保护 inventory_transactions
-- 与 audit_logs。这里只替换 finance_transactions 上的触发器。

CREATE OR REPLACE FUNCTION finance_ledger_mutation_guard()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND OLD.category = 'EXPENSE'
     AND OLD.notes LIKE 'TEST_%'
     AND EXISTS (
       SELECT 1 FROM public.stores s
       WHERE s.id = OLD.store_id AND s.code = 'VERIFY_SALES_ONLY'
     )
  THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION '% 属于只增不改的流水账，禁止 UPDATE/DELETE', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS finance_transactions_immutable ON public.finance_transactions;
CREATE TRIGGER finance_transactions_immutable
BEFORE UPDATE OR DELETE ON public.finance_transactions
FOR EACH ROW EXECUTE FUNCTION finance_ledger_mutation_guard();
