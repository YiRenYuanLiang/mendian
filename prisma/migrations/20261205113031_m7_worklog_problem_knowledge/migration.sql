-- CreateTable
CREATE TABLE "work_logs" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "author_name" TEXT NOT NULL,
    "log_date" DATE NOT NULL,
    "content" TEXT,
    "sales_summary" TEXT,
    "recycle_summary" TEXT,
    "repair_summary" TEXT,
    "done_items" TEXT,
    "issues" TEXT,
    "causes" TEXT,
    "solutions" TEXT,
    "pending_items" TEXT,
    "tomorrow_plan" TEXT,
    "need_boss_help" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_log_comments" (
    "id" UUID NOT NULL,
    "log_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_log_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "problem_reports" (
    "id" UUID NOT NULL,
    "problem_no" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "reporter_name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "assignee_id" UUID,
    "assignee_name" TEXT,
    "due_date" DATE,
    "root_cause" TEXT,
    "solution" TEXT,
    "execution_feedback" TEXT,
    "reviewed_by" UUID,
    "reviewed_by_name" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_comment" TEXT,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "problem_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "problem_comments" (
    "id" UUID NOT NULL,
    "problem_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "problem_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "problem_assignments" (
    "id" UUID NOT NULL,
    "problem_id" UUID NOT NULL,
    "assignee_id" UUID NOT NULL,
    "assignee_name" TEXT NOT NULL,
    "assigned_by_id" UUID NOT NULL,
    "assigned_by_name" TEXT NOT NULL,
    "deadline" DATE,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "problem_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_articles" (
    "id" UUID NOT NULL,
    "store_id" UUID,
    "source_problem_id" UUID,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "keywords" TEXT,
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "author_id" UUID NOT NULL,
    "author_name" TEXT NOT NULL,
    "reviewed_by" UUID,
    "reviewed_by_name" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_comment" TEXT,
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "owner_type" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "stored_path" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "uploaded_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_logs_store_id_log_date_idx" ON "work_logs"("store_id", "log_date");

-- CreateIndex
CREATE INDEX "work_logs_status_idx" ON "work_logs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "work_logs_author_id_log_date_key" ON "work_logs"("author_id", "log_date");

-- CreateIndex
CREATE INDEX "work_log_comments_log_id_created_at_idx" ON "work_log_comments"("log_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "problem_reports_problem_no_key" ON "problem_reports"("problem_no");

-- CreateIndex
CREATE INDEX "problem_reports_store_id_status_idx" ON "problem_reports"("store_id", "status");

-- CreateIndex
CREATE INDEX "problem_reports_assignee_id_status_idx" ON "problem_reports"("assignee_id", "status");

-- CreateIndex
CREATE INDEX "problem_reports_due_date_idx" ON "problem_reports"("due_date");

-- CreateIndex
CREATE INDEX "problem_reports_created_at_idx" ON "problem_reports"("created_at");

-- CreateIndex
CREATE INDEX "problem_comments_problem_id_created_at_idx" ON "problem_comments"("problem_id", "created_at");

-- CreateIndex
CREATE INDEX "problem_assignments_problem_id_created_at_idx" ON "problem_assignments"("problem_id", "created_at");

-- CreateIndex
CREATE INDEX "knowledge_articles_status_category_idx" ON "knowledge_articles"("status", "category");

-- CreateIndex
CREATE INDEX "knowledge_articles_store_id_idx" ON "knowledge_articles"("store_id");

-- CreateIndex
CREATE INDEX "knowledge_articles_source_problem_id_idx" ON "knowledge_articles"("source_problem_id");

-- CreateIndex
CREATE INDEX "attachments_owner_type_owner_id_idx" ON "attachments"("owner_type", "owner_id");

-- CreateIndex
CREATE INDEX "attachments_sha256_idx" ON "attachments"("sha256");

-- AddForeignKey
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_comments" ADD CONSTRAINT "work_log_comments_log_id_fkey" FOREIGN KEY ("log_id") REFERENCES "work_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_comments" ADD CONSTRAINT "work_log_comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_reports" ADD CONSTRAINT "problem_reports_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_reports" ADD CONSTRAINT "problem_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_reports" ADD CONSTRAINT "problem_reports_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_comments" ADD CONSTRAINT "problem_comments_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "problem_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_comments" ADD CONSTRAINT "problem_comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_assignments" ADD CONSTRAINT "problem_assignments_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "problem_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_assignments" ADD CONSTRAINT "problem_assignments_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_assignments" ADD CONSTRAINT "problem_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_source_problem_id_fkey" FOREIGN KEY ("source_problem_id") REFERENCES "problem_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
