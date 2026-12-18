-- CreateTable
CREATE TABLE `executions` (
    `id` CHAR(36) NOT NULL,
    `workspace_id` CHAR(36) NOT NULL,
    `workflow_id` CHAR(36) NOT NULL,
    `workflow_version_id` CHAR(36) NULL,
    `draft_graph_snapshot` JSON NULL,
    `mode` ENUM('MANUAL', 'TEST', 'WEBHOOK', 'SCHEDULE', 'RETRY') NOT NULL,
    `status` ENUM('PENDING', 'QUEUED', 'RUNNING', 'WAITING', 'SUCCESS', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'QUEUED',
    `trigger_node_id` VARCHAR(64) NOT NULL,
    `trigger_data` JSON NULL,
    `triggered_by_id` CHAR(36) NULL,
    `retry_of_id` CHAR(36) NULL,
    `dedupe_key` VARCHAR(255) NULL,
    `priority` TINYINT NOT NULL DEFAULT 1,
    `resume_at` DATETIME(3) NULL,
    `cancel_requested_at` DATETIME(3) NULL,
    `event_seq` INTEGER NOT NULL DEFAULT 0,
    `active_ms` INTEGER NOT NULL DEFAULT 0,
    `error_code` VARCHAR(64) NULL,
    `error_message` VARCHAR(1000) NULL,
    `queued_at` DATETIME(3) NULL,
    `started_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `duration_ms` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `executions_workspace_id_created_at_idx`(`workspace_id`, `created_at`),
    INDEX `executions_workspace_id_status_created_at_idx`(`workspace_id`, `status`, `created_at`),
    INDEX `executions_workflow_id_created_at_idx`(`workflow_id`, `created_at`),
    INDEX `executions_status_resume_at_idx`(`status`, `resume_at`),
    INDEX `executions_retry_of_id_idx`(`retry_of_id`),
    UNIQUE INDEX `executions_workflow_id_dedupe_key_key`(`workflow_id`, `dedupe_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `node_executions` (
    `id` CHAR(36) NOT NULL,
    `execution_id` CHAR(36) NOT NULL,
    `node_id` VARCHAR(64) NOT NULL,
    `node_type` VARCHAR(64) NOT NULL,
    `status` ENUM('PENDING', 'RUNNING', 'WAITING', 'SUCCESS', 'FAILED', 'SKIPPED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `attempt` TINYINT NOT NULL DEFAULT 0,
    `output` JSON NULL,
    `output_truncated` BOOLEAN NOT NULL DEFAULT false,
    `output_branch` VARCHAR(64) NULL,
    `branches` JSON NULL,
    `variables` JSON NULL,
    `resume_state` JSON NULL,
    `error` JSON NULL,
    `copied_from_id` CHAR(36) NULL,
    `started_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `duration_ms` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `node_executions_copied_from_id_idx`(`copied_from_id`),
    UNIQUE INDEX `node_executions_execution_id_node_id_key`(`execution_id`, `node_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `execution_logs` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `execution_id` CHAR(36) NOT NULL,
    `node_id` VARCHAR(64) NULL,
    `level` ENUM('DEBUG', 'INFO', 'WARN', 'ERROR') NOT NULL,
    `message` VARCHAR(2000) NOT NULL,
    `data` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `execution_logs_execution_id_id_idx`(`execution_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `executions` ADD CONSTRAINT `executions_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `executions` ADD CONSTRAINT `executions_workflow_id_fkey` FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `executions` ADD CONSTRAINT `executions_workflow_version_id_fkey` FOREIGN KEY (`workflow_version_id`) REFERENCES `workflow_versions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `executions` ADD CONSTRAINT `executions_triggered_by_id_fkey` FOREIGN KEY (`triggered_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `executions` ADD CONSTRAINT `executions_retry_of_id_fkey` FOREIGN KEY (`retry_of_id`) REFERENCES `executions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `node_executions` ADD CONSTRAINT `node_executions_execution_id_fkey` FOREIGN KEY (`execution_id`) REFERENCES `executions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `node_executions` ADD CONSTRAINT `node_executions_copied_from_id_fkey` FOREIGN KEY (`copied_from_id`) REFERENCES `node_executions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `execution_logs` ADD CONSTRAINT `execution_logs_execution_id_fkey` FOREIGN KEY (`execution_id`) REFERENCES `executions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
