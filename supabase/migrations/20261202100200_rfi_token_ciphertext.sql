-- RFI links: keep an encrypted copy of the public token so the OS can offer
-- "Copy link" after creation and the reminder job can email the same link.
--
-- token_hash stays the only thing the public routes compare against. The
-- ciphertext is AES-256-GCM under APP_ENCRYPTION_KEY (lib/crypto/tokens.ts),
-- the same scheme as the stored Google tokens; it is never sent to a browser
-- except as the finished link on an owner/admin OS page. When the key is not
-- configured the column stays null and the OS asks for "Regenerate link".
alter table rfi_requests add column if not exists token_ciphertext text;

comment on column rfi_requests.token_ciphertext is
  'AES-256-GCM of the public link token (APP_ENCRYPTION_KEY). Never compared, only decrypted to rebuild the link for Copy link and reminders.';
