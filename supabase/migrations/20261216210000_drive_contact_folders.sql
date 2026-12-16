-- ============================================================================
-- Google Drive folders for contacts.
--
-- Contacts get their own Drive folder (made on first upload):
--   Clients/<Account>/People/<Contact>   contact at an account
--   Clients/<Contact>                    contact with no account (a sole trader);
--                                        projects linked only to them nest inside
-- Accounts already had folders (Clients/<Account>), with engagement and project
-- folders inside, so files uploaded before the work starts stay put.
--
-- Only change: allow entity_type 'contact' in drive_folders.
-- ============================================================================

alter table public.drive_folders drop constraint if exists drive_folders_entity_type_check;
alter table public.drive_folders
  add constraint drive_folders_entity_type_check
  check (entity_type in ('clients', 'internal', 'internal_projects', 'account', 'contact', 'engagement', 'project'));
