-- CreateIndex
CREATE INDEX `executions_status_created_at_idx` ON `executions`(`status`, `created_at`);
