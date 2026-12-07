/*
  Warnings:

  - Added the required column `transaction_date` to the `finance_transactions` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
-- finance_transactions 受只增不改触发器保护，无法直接 UPDATE 回填历史行。
-- 这里临时摘除触发器 → 加列（带默认值）→ 用 created_at 回填业务日期 → 去掉默认值 → 恢复触发器。
DROP TRIGGER IF EXISTS finance_transactions_immutable ON "finance_transactions";

ALTER TABLE "finance_transactions" ADD COLUMN     "counterparty" TEXT,
ADD COLUMN     "expense_category_id" UUID,
ADD COLUMN     "payable_id" UUID,
ADD COLUMN     "receivable_id" UUID,
ADD COLUMN     "transaction_date" DATE NOT NULL DEFAULT CURRENT_DATE;

UPDATE "finance_transactions" SET "transaction_date" = "created_at"::date;

ALTER TABLE "finance_transactions" ALTER COLUMN "transaction_date" DROP DEFAULT;

CREATE TRIGGER finance_transactions_immutable
BEFORE UPDATE OR DELETE ON "finance_transactions"
FOR EACH ROW EXECUTE FUNCTION reject_ledger_mutation();

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'OUT',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receivables" (
    "id" UUID NOT NULL,
    "receivable_no" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "customer_id" UUID,
    "party_name" TEXT NOT NULL,
    "party_phone" TEXT,
    "source_type" TEXT NOT NULL DEFAULT 'MANUAL',
    "source_id" TEXT,
    "source_no" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "received_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "due_date" DATE,
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "receivables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payables" (
    "id" UUID NOT NULL,
    "payable_no" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "supplier_id" UUID,
    "party_name" TEXT NOT NULL,
    "party_phone" TEXT,
    "source_type" TEXT NOT NULL DEFAULT 'MANUAL',
    "source_id" TEXT,
    "source_no" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "due_date" DATE,
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_reconciliations" (
    "id" UUID NOT NULL,
    "reconcile_no" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "reconcile_date" DATE NOT NULL,
    "system_balance" DECIMAL(18,2) NOT NULL,
    "actual_balance" DECIMAL(18,2) NOT NULL,
    "diff_amount" DECIMAL(18,2) NOT NULL,
    "adjusted" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_code_key" ON "expense_categories"("code");

-- CreateIndex
CREATE INDEX "expense_categories_direction_is_active_idx" ON "expense_categories"("direction", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "receivables_receivable_no_key" ON "receivables"("receivable_no");

-- CreateIndex
CREATE INDEX "receivables_store_id_status_idx" ON "receivables"("store_id", "status");

-- CreateIndex
CREATE INDEX "receivables_customer_id_idx" ON "receivables"("customer_id");

-- CreateIndex
CREATE INDEX "receivables_due_date_idx" ON "receivables"("due_date");

-- CreateIndex
CREATE UNIQUE INDEX "payables_payable_no_key" ON "payables"("payable_no");

-- CreateIndex
CREATE INDEX "payables_store_id_status_idx" ON "payables"("store_id", "status");

-- CreateIndex
CREATE INDEX "payables_supplier_id_idx" ON "payables"("supplier_id");

-- CreateIndex
CREATE INDEX "payables_due_date_idx" ON "payables"("due_date");

-- CreateIndex
CREATE UNIQUE INDEX "cash_reconciliations_reconcile_no_key" ON "cash_reconciliations"("reconcile_no");

-- CreateIndex
CREATE INDEX "cash_reconciliations_store_id_reconcile_date_idx" ON "cash_reconciliations"("store_id", "reconcile_date");

-- CreateIndex
CREATE INDEX "cash_reconciliations_account_id_reconcile_date_idx" ON "cash_reconciliations"("account_id", "reconcile_date");

-- CreateIndex
CREATE INDEX "finance_transactions_store_id_transaction_date_idx" ON "finance_transactions"("store_id", "transaction_date");

-- CreateIndex
CREATE INDEX "finance_transactions_category_idx" ON "finance_transactions"("category");

-- CreateIndex
CREATE INDEX "finance_transactions_receivable_id_idx" ON "finance_transactions"("receivable_id");

-- CreateIndex
CREATE INDEX "finance_transactions_payable_id_idx" ON "finance_transactions"("payable_id");

-- AddForeignKey
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_expense_category_id_fkey" FOREIGN KEY ("expense_category_id") REFERENCES "expense_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_receivable_id_fkey" FOREIGN KEY ("receivable_id") REFERENCES "receivables"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_payable_id_fkey" FOREIGN KEY ("payable_id") REFERENCES "payables"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receivables" ADD CONSTRAINT "receivables_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receivables" ADD CONSTRAINT "receivables_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payables" ADD CONSTRAINT "payables_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payables" ADD CONSTRAINT "payables_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_reconciliations" ADD CONSTRAINT "cash_reconciliations_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_reconciliations" ADD CONSTRAINT "cash_reconciliations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "finance_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
