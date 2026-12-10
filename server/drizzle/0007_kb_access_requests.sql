CREATE TABLE `kb_access_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kb_id` int NOT NULL,
	`user_id` int NOT NULL,
	`status` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	`handled_by` int,
	`handled_at` timestamp,
	CONSTRAINT `kb_access_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `kb_access_requests_kb_user_uq` UNIQUE(`kb_id`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `kb_access_requests` ADD CONSTRAINT `kb_access_requests_kb_id_knowledge_bases_id_fk` FOREIGN KEY (`kb_id`) REFERENCES `knowledge_bases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kb_access_requests` ADD CONSTRAINT `kb_access_requests_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kb_access_requests` ADD CONSTRAINT `kb_access_requests_handled_by_users_id_fk` FOREIGN KEY (`handled_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `kb_access_requests_kb_status_idx` ON `kb_access_requests` (`kb_id`,`status`);