CREATE TABLE `events` (
	`site` text NOT NULL,
	`seq` integer NOT NULL,
	`token` text NOT NULL,
	`payload` text NOT NULL,
	`hash` text NOT NULL,
	PRIMARY KEY(`site`, `seq`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `once_per_site` ON `events` (`site`,`token`);