CREATE TABLE `doc_revisions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`doc_id` int NOT NULL,
	`version` int NOT NULL,
	`content_md` mediumtext NOT NULL,
	`user_id` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `doc_revisions_id` PRIMARY KEY(`id`),
	CONSTRAINT `doc_revisions_doc_version_uq` UNIQUE(`doc_id`,`version`)
);
--> statement-breakpoint
ALTER TABLE `doc_revisions` ADD CONSTRAINT `doc_revisions_doc_id_documents_id_fk` FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;--> statement-breakpoint
ALTER TABLE `doc_revisions` ADD CONSTRAINT `doc_revisions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION;