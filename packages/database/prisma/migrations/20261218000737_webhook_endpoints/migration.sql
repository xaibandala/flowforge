-- CreateTable
CREATE TABLE `webhook_endpoints` (
    `id` CHAR(36) NOT NULL,
    `public_id` CHAR(32) NOT NULL,
    `workspace_id` CHAR(36) NOT NULL,
    `workflow_id` CHAR(36) NOT NULL,
    `node_id` VARCHAR(64) NOT NULL,
    `signing_secret_encrypted` TEXT NOT NULL,
    `require_signature` BOOLEAN NOT NULL DEFAULT true,
    `method` VARCHAR(10) NOT NULL DEFAULT 'POST',
    `is_active` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `webhook_endpoints_public_id_key`(`public_id`),
    INDEX `webhook_endpoints_workspace_id_idx`(`workspace_id`),
    UNIQUE INDEX `webhook_endpoints_workflow_id_node_id_key`(`workflow_id`, `node_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `webhook_endpoints` ADD CONSTRAINT `webhook_endpoints_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `webhook_endpoints` ADD CONSTRAINT `webhook_endpoints_workflow_id_fkey` FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
