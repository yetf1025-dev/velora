CREATE TABLE `comments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`doc_id` int NOT NULL,
	`user_id` int NOT NULL,
	`body` text NOT NULL,
	`anchor_json` json NOT NULL,
	`mismatch` boolean NOT NULL DEFAULT false,
	`resolved` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `comments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `doc_assets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`doc_id` int NOT NULL,
	`asset_id` varchar(64) NOT NULL,
	`filename` varchar(255) NOT NULL,
	`src_path` varchar(1024),
	`mime` varchar(127) NOT NULL DEFAULT 'application/octet-stream',
	`size_int` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `doc_assets_id` PRIMARY KEY(`id`),
	CONSTRAINT `doc_assets_asset_id_uq` UNIQUE(`asset_id`)
);
--> statement-breakpoint
CREATE TABLE `doc_collaborators` (
	`id` int AUTO_INCREMENT NOT NULL,
	`doc_id` int NOT NULL,
	`user_id` int NOT NULL,
	`role` enum('owner','manager','editor','reader') NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `doc_collaborators_id` PRIMARY KEY(`id`),
	CONSTRAINT `doc_collaborators_doc_user_uq` UNIQUE(`doc_id`,`user_id`)
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`title` varchar(512) NOT NULL,
	`owner_id` int NOT NULL,
	`content_md` mediumtext NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`status` enum('active','archived','deleted') NOT NULL DEFAULT 'active',
	`link_share` enum('none','read') NOT NULL DEFAULT 'none',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `documents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` int AUTO_INCREMENT NOT NULL,
	`username` varchar(191) NOT NULL,
	`email` varchar(191) NOT NULL,
	`display_name` varchar(191) NOT NULL,
	`feishu_open_id` varchar(64),
	`feishu_user_id` varchar(64),
	`avatar_url` varchar(512),
	`ldap_dn` varchar(512),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_username_uq` UNIQUE(`username`),
	CONSTRAINT `users_email_uq` UNIQUE(`email`),
	CONSTRAINT `users_feishu_open_id_uq` UNIQUE(`feishu_open_id`)
);
--> statement-breakpoint
ALTER TABLE `comments` ADD CONSTRAINT `comments_doc_id_documents_id_fk` FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `comments` ADD CONSTRAINT `comments_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `doc_assets` ADD CONSTRAINT `doc_assets_doc_id_documents_id_fk` FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `doc_collaborators` ADD CONSTRAINT `doc_collaborators_doc_id_documents_id_fk` FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `doc_collaborators` ADD CONSTRAINT `doc_collaborators_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `documents` ADD CONSTRAINT `documents_owner_id_users_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;