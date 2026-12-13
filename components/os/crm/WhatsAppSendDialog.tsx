'use client'

import Modal from '@/components/ui/Modal'
import { WhatsAppComposer } from '../WhatsAppTimeline'

/** One WhatsApp message to one contact, from Rob's own number via the live bridge. */
export default function WhatsAppSendDialog({
  contactId,
  contactName,
  phone,
  onClose,
  onSent,
}: {
  contactId: string
  contactName: string
  phone: string
  onClose: () => void
  onSent: () => void
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title="WhatsApp message"
      closeLabel="Close WhatsApp message"
      overlayClassName="p-4"
      panelClassName="w-full max-w-md rounded-card border border-[var(--border)] bg-[var(--bg)] p-5 shadow-[var(--shadow-lg)]"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[var(--text)]">WhatsApp {contactName}</h2>
        <button type="button" onClick={onClose} aria-label="Close WhatsApp message" className="text-[var(--text-3)] hover:text-[var(--text)]">✕</button>
      </div>
      <p className="mt-1 text-sm text-[var(--text-2)]">To {phone}. It appears in their Activity once sent.</p>
      <div className="mt-4">
        <WhatsAppComposer target={{ contactId }} placeholder={`Message ${contactName.split(/\s+/)[0] || contactName}`} autoFocus onSent={() => onSent()} />
      </div>
    </Modal>
  )
}
