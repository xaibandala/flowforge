-- CreateTable
CREATE TABLE `scheduled_triggers` (
    `id` CHAR(36) NOT NULL,
    `workspace_id` CHAR(36) NOT NULL,
    `workflow_id` CHAR(36) NOT NULL,
    `node_id` VARCHAR(64) NOT NULL,
    `cron_expression` VARCHAR(100) NOT NULL,
    `timezone` VARCHAR(64) NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT false,
    `last_fired_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `scheduled_triggers_is_active_idx`(`is_active`),
    INDEX `scheduled_triggers_workspace_id_idx`(`workspace_id`),
    UNIQUE INDEX `scheduled_triggers_workflow_id_node_id_key`(`workflow_id`, `node_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `scheduled_triggers` ADD CONSTRAINT `scheduled_triggers_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `scheduled_triggers` ADD CONSTRAINT `scheduled_triggers_workflow_id_fkey` FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
