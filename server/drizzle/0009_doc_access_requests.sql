CREATE TABLE `doc_access_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`doc_id` int NOT NULL,
	`user_id` int NOT NULL,
	`status` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	`handled_by` int,
	`handled_at` timestamp,
	CONSTRAINT `doc_access_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `doc_access_requests_doc_user_uq` UNIQUE(`doc_id`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `doc_access_requests` ADD CONSTRAINT `doc_access_requests_doc_id_documents_id_fk` FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `doc_access_requests` ADD CONSTRAINT `doc_access_requests_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `doc_access_requests` ADD CONSTRAINT `doc_access_requests_handled_by_users_id_fk` FOREIGN KEY (`handled_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `doc_access_requests_doc_status_idx` ON `doc_access_requests` (`doc_id`,`status`);