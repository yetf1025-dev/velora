CREATE TABLE `kb_folders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kb_id` int NOT NULL,
	`name` varchar(191) NOT NULL,
	`parent_id` int,
	`created_by` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `kb_folders_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `kb_members` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kb_id` int NOT NULL,
	`user_id` int NOT NULL,
	`role` enum('owner','manager','editor','reader') NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `kb_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `kb_members_kb_user_uq` UNIQUE(`kb_id`,`user_id`)
);
--> statement-breakpoint
CREATE TABLE `knowledge_bases` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(191) NOT NULL,
	`description` varchar(512) NOT NULL DEFAULT '',
	`icon` varchar(16) NOT NULL DEFAULT '📚',
	`owner_id` int NOT NULL,
	`visibility` enum('private','discoverable') NOT NULL DEFAULT 'private',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `knowledge_bases_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `documents` ADD `kb_id` int;--> statement-breakpoint
ALTER TABLE `documents` ADD `kb_folder_id` int;--> statement-breakpoint
ALTER TABLE `kb_folders` ADD CONSTRAINT `kb_folders_kb_id_knowledge_bases_id_fk` FOREIGN KEY (`kb_id`) REFERENCES `knowledge_bases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kb_folders` ADD CONSTRAINT `kb_folders_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kb_members` ADD CONSTRAINT `kb_members_kb_id_knowledge_bases_id_fk` FOREIGN KEY (`kb_id`) REFERENCES `knowledge_bases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kb_members` ADD CONSTRAINT `kb_members_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `knowledge_bases` ADD CONSTRAINT `knowledge_bases_owner_id_users_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `kb_folders_kb_parent_idx` ON `kb_folders` (`kb_id`,`parent_id`);--> statement-breakpoint
ALTER TABLE `documents` ADD CONSTRAINT `documents_kb_id_knowledge_bases_id_fk` FOREIGN KEY (`kb_id`) REFERENCES `knowledge_bases`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `documents` ADD CONSTRAINT `documents_kb_folder_id_kb_folders_id_fk` FOREIGN KEY (`kb_folder_id`) REFERENCES `kb_folders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `documents_kb_idx` ON `documents` (`kb_id`);