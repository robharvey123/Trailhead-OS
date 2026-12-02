/** Sender defaults and the default client intro. Client-safe. */

export const DEFAULT_FROM = {
  name: 'Rob Harvey',
  email: 'rob@trailheadholdings.uk',
  phone: '+44 7525 423700',
} as const

export function defaultIntro(recipientName: string | null | undefined): string {
  const first = recipientName?.trim().split(/\s+/)[0]
  return [
    `Hi${first ? ` ${first}` : ''},`,
    '',
    'To build your website I need a few details, some photos and your logo. This page lists everything in one place.',
    'Answer what you can, skip anything you are not sure about, and press "I need help" if you get stuck. It saves as you go, so you can stop and come back to this same link at any time.',
    '',
    'Thanks, Rob',
  ].join('\n')
}
