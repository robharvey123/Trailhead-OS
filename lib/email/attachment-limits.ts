/**
 * Attachments travel inside the send request as base64, and Vercel caps a
 * function's request body at 4.5 MB. Base64 adds a third, so ~3 MB of files
 * per email is the most that fits with room for the body. Anything bigger goes
 * as a Drive link instead.
 */
export const EMAIL_ATTACHMENT_LIMIT_BYTES = 3 * 1024 * 1024

/** Bytes a base64 string decodes to. */
export function base64Bytes(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad)
}

export function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}
