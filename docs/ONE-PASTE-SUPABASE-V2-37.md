# Abatement Link v2.37 — One-paste Supabase migration

## Which SQL to run

Use **only** `database/abatement-link-v2-37-ONE-PASTE-P1-P2.sql` when upgrading the existing v2.35 Supabase database. It combines P1 Safety and P2 Project Notifications, in that order, in **one SQL editor submission and one transaction**. P3 adds no database SQL changes.

Do **not** run the original P1 and P2 migrations in addition to this combined file. Do **not** rerun v2.28–v2.35. The originals are retained only for audit/history.

## Conditions before running

1. Take a recoverable Supabase database backup and record restoration instructions.
2. Confirm you are using the correct project and that v2.35 is already installed. The combined SQL has a prerequisite guard, but cannot verify all permissions or application expectations.
3. Test the script on a staging copy first, especially existing users, projects, retired/duplicate device serials, and RLS.
4. Paste the **entire file** into Supabase **SQL Editor** as one command/batch. Do not paste a fragment. It includes `BEGIN` and `COMMIT`; if anything fails the transaction rolls back.
5. Verify new table `public.project_notification_subscriptions`, device `retired_at`, `source_event_key`, `timestamp_quality`, and test user permissions with at least two accounts.
6. Only deploy the corresponding v2.37 frontend and Netlify functions after full tests and separate approval.

## Important notes

- This script is intended for the **previously deployed v2.35 schema**, not a fresh database.
- Device deletion is replaced by history-preserving retirement; third-party tools that delete device rows will now fail by design.
- P1 changes physical device login and transfer semantics. Validate those against firmware before production.
- Notifications require backend configuration for any real email/push delivery.
- SQL Editor success does not mean the website has been deployed.

## Rollback

Because these changes alter function definitions and data retention behaviour, rollback must restore from the pre-migration database backup or use a separately audited migration. Do not improvise `DROP TABLE` or disable RLS in production.
