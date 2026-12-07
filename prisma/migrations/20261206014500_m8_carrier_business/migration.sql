-- AlterTable
ALTER TABLE "commission_records" ADD COLUMN     "carrier_business_id" UUID,
ALTER COLUMN "order_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "finance_transactions" ADD COLUMN     "carrier_rebate_id" UUID;

-- CreateTable
CREATE TABLE "carriers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carriers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carrier_plans" (
    "id" UUID NOT NULL,
    "carrier_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "monthly_fee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "contract_months" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carrier_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carrier_businesses" (
    "id" UUID NOT NULL,
    "biz_no" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "carrier_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "biz_date" DATE NOT NULL,
    "customer_id" UUID,
    "customer_name" TEXT,
    "customer_phone" TEXT,
    "employee_id" UUID,
    "phone_number" TEXT,
    "plan_id" UUID,
    "plan_name" TEXT,
    "monthly_fee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "contract_months" INTEGER,
    "contract_end_date" DATE,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cost_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "gross_profit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pay_method" TEXT,
    "account_id" UUID,
    "sales_order_id" UUID,
    "serial_number_id" UUID,
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carrier_businesses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carrier_rebates" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "carrier_id" UUID NOT NULL,
    "expected_amount" DECIMAL(18,2) NOT NULL,
    "expected_date" DATE,
    "received_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "received_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carrier_rebates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "carriers_code_key" ON "carriers"("code");

-- CreateIndex
CREATE INDEX "carriers_is_active_sort_order_idx" ON "carriers"("is_active", "sort_order");

-- CreateIndex
CREATE INDEX "carrier_plans_carrier_id_type_is_active_idx" ON "carrier_plans"("carrier_id", "type", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "carrier_businesses_biz_no_key" ON "carrier_businesses"("biz_no");

-- CreateIndex
CREATE INDEX "carrier_businesses_store_id_biz_date_idx" ON "carrier_businesses"("store_id", "biz_date");

-- CreateIndex
CREATE INDEX "carrier_businesses_store_id_type_status_idx" ON "carrier_businesses"("store_id", "type", "status");

-- CreateIndex
CREATE INDEX "carrier_businesses_phone_number_idx" ON "carrier_businesses"("phone_number");

-- CreateIndex
CREATE INDEX "carrier_businesses_employee_id_idx" ON "carrier_businesses"("employee_id");

-- CreateIndex
CREATE INDEX "carrier_businesses_sales_order_id_idx" ON "carrier_businesses"("sales_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "carrier_rebates_business_id_key" ON "carrier_rebates"("business_id");

-- CreateIndex
CREATE INDEX "carrier_rebates_store_id_status_idx" ON "carrier_rebates"("store_id", "status");

-- CreateIndex
CREATE INDEX "carrier_rebates_carrier_id_idx" ON "carrier_rebates"("carrier_id");

-- CreateIndex
CREATE INDEX "carrier_rebates_expected_date_idx" ON "carrier_rebates"("expected_date");

-- CreateIndex
CREATE INDEX "commission_records_carrier_business_id_idx" ON "commission_records"("carrier_business_id");

-- CreateIndex
CREATE INDEX "finance_transactions_carrier_rebate_id_idx" ON "finance_transactions"("carrier_rebate_id");

-- AddForeignKey
ALTER TABLE "commission_records" ADD CONSTRAINT "commission_records_carrier_business_id_fkey" FOREIGN KEY ("carrier_business_id") REFERENCES "carrier_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_carrier_rebate_id_fkey" FOREIGN KEY ("carrier_rebate_id") REFERENCES "carrier_rebates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_plans" ADD CONSTRAINT "carrier_plans_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "carrier_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "finance_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_businesses" ADD CONSTRAINT "carrier_businesses_serial_number_id_fkey" FOREIGN KEY ("serial_number_id") REFERENCES "product_serial_numbers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_rebates" ADD CONSTRAINT "carrier_rebates_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "carrier_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_rebates" ADD CONSTRAINT "carrier_rebates_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_rebates" ADD CONSTRAINT "carrier_rebates_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============ 数据初始化：权限点、角色授权、运营商字典 ============

-- 1. 权限点（幂等）
INSERT INTO "permissions" ("id", "code", "name", "module", "description", "sort_order", "created_at")
VALUES
  (gen_random_uuid(), 'carrier.read',   '查看运营商业务', '运营商', '查看号卡/合约机/宽带/充值登记与返利台账', 100, NOW()),
  (gen_random_uuid(), 'carrier.write',  '登记运营商业务', '运营商', '新增、修改、取消运营商业务单',           101, NOW()),
  (gen_random_uuid(), 'carrier.rebate', '核销运营商返利', '运营商', '登记返利到账并写入财务流水',             102, NOW())
ON CONFLICT ("code") DO NOTHING;

-- 2. 角色授权：老板/系统管理员/店长全量，销售员工可登记但不能核销返利
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE (r."code" IN ('BOSS', 'SYS_ADMIN', 'STORE_MANAGER')
       AND p."code" IN ('carrier.read', 'carrier.write', 'carrier.rebate'))
   OR (r."code" = 'SALES' AND p."code" IN ('carrier.read', 'carrier.write'))
ON CONFLICT DO NOTHING;

-- 3. 运营商字典（幂等）
INSERT INTO "carriers" ("id", "code", "name", "sort_order", "is_active", "created_at", "updated_at")
VALUES
  (gen_random_uuid(), 'CMCC', '中国移动', 1, true, NOW(), NOW()),
  (gen_random_uuid(), 'CUCC', '中国联通', 2, true, NOW(), NOW()),
  (gen_random_uuid(), 'CTCC', '中国电信', 3, true, NOW(), NOW()),
  (gen_random_uuid(), 'CBN',  '中国广电', 4, true, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;
