-- AlterTable
ALTER TABLE "commission_records" ADD COLUMN     "repair_order_id" UUID;

-- CreateTable
CREATE TABLE "repair_orders" (
    "id" UUID NOT NULL,
    "order_no" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "received_date" DATE NOT NULL,
    "completed_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "customer_id" UUID,
    "customer_name" TEXT,
    "customer_phone" TEXT,
    "device_brand" TEXT,
    "device_model" TEXT,
    "device_imei" TEXT,
    "device_color" TEXT,
    "fault_desc" TEXT NOT NULL,
    "diagnosis" TEXT,
    "repair_result" TEXT,
    "labor_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "parts_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "quoted_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "parts_cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "gross_profit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pay_method" TEXT,
    "account_id" UUID,
    "technician_id" UUID,
    "warranty_days" INTEGER NOT NULL DEFAULT 0,
    "warranty_until" DATE,
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "repair_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repair_parts" (
    "id" UUID NOT NULL,
    "repair_order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(18,2) NOT NULL,
    "unit_cost" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "cost_amount" DECIMAL(18,2) NOT NULL,
    "parts_issued" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repair_parts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "repair_orders_order_no_key" ON "repair_orders"("order_no");

-- CreateIndex
CREATE INDEX "repair_orders_store_id_received_date_idx" ON "repair_orders"("store_id", "received_date");

-- CreateIndex
CREATE INDEX "repair_orders_store_id_status_idx" ON "repair_orders"("store_id", "status");

-- CreateIndex
CREATE INDEX "repair_orders_customer_phone_idx" ON "repair_orders"("customer_phone");

-- CreateIndex
CREATE INDEX "repair_orders_technician_id_idx" ON "repair_orders"("technician_id");

-- CreateIndex
CREATE INDEX "repair_orders_device_imei_idx" ON "repair_orders"("device_imei");

-- CreateIndex
CREATE INDEX "repair_parts_repair_order_id_idx" ON "repair_parts"("repair_order_id");

-- CreateIndex
CREATE INDEX "repair_parts_product_id_idx" ON "repair_parts"("product_id");

-- CreateIndex
CREATE INDEX "commission_records_repair_order_id_idx" ON "commission_records"("repair_order_id");

-- AddForeignKey
ALTER TABLE "commission_records" ADD CONSTRAINT "commission_records_repair_order_id_fkey" FOREIGN KEY ("repair_order_id") REFERENCES "repair_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "finance_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_parts" ADD CONSTRAINT "repair_parts_repair_order_id_fkey" FOREIGN KEY ("repair_order_id") REFERENCES "repair_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_parts" ADD CONSTRAINT "repair_parts_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============ 数据初始化：权限点与角色授权 ============

-- 1. 权限点（幂等）
INSERT INTO "permissions" ("id", "code", "name", "module", "description", "sort_order", "created_at")
VALUES
  (gen_random_uuid(), 'repair.read',  '查看维修业务', '维修', '查看维修工单、配件用料与统计',       110, NOW()),
  (gen_random_uuid(), 'repair.write', '登记维修工单', '维修', '接单、流转状态、登记配件与收款',     111, NOW())
ON CONFLICT ("code") DO NOTHING;

-- 2. 角色授权：老板/系统管理员/店长全量，销售员工可登记维修
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('BOSS', 'SYS_ADMIN', 'STORE_MANAGER', 'SALES')
  AND p."code" IN ('repair.read', 'repair.write')
ON CONFLICT DO NOTHING;
