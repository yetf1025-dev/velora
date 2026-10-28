CREATE TABLE `doc_stars` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`doc_id` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `doc_stars_id` PRIMARY KEY(`id`),
	CONSTRAINT `doc_stars_user_doc_uq` UNIQUE(`user_id`,`doc_id`)
);
--> statement-breakpoint
ALTER TABLE `doc_stars` ADD CONSTRAINT `doc_stars_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `doc_stars` ADD CONSTRAINT `doc_stars_doc_id_documents_id_fk` FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON DELETE cascade ON UPDATE no action;