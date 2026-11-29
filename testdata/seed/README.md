# Development seed fixture

All five accounts use the password `spraywall`:

- `admin@spraywall.test`
- `user2@spraywall.test`
- `user3@spraywall.test`
- `user4@spraywall.test`
- `user5@spraywall.test`

Run `make seed` to replace the current database and MinIO bucket contents with this fixture. Seeding uploads and verifies fixture images before restoring the database transactionally, and prunes other bucket objects only after the database succeeds. Overwritten fixture objects are backed up under `.snapshots/seed.*` (gitignored); before the database commits, the script restores them automatically when possible and prints a manual rollback command if recovery is needed. A failed or interrupted seed can leave newly uploaded fixture-only objects behind. If the database restore succeeds but pruning fails, rerun `make seed` to finish; do not roll back MinIO after the database commits. With the dev stack running, `make snapshot` regenerates the sanitized fixture and first saves an unsanitized local backup under `.snapshots/`. Only wall-image objects referenced by the sanitized database are included; image contents are not anonymized, so only snapshot data safe to share should be committed.
