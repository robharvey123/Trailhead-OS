import type { ContractEventType, ContractStatus } from './types'

export const CONTRACT_STATUS_PILL: Record<ContractStatus, { text: string; cls: string }> = {
  draft: { text: 'Draft', cls: 'status-grey' },
  issued: { text: 'Awaiting signature', cls: 'status-amber' },
  signed: { text: 'Signed', cls: 'status-green' },
  void: { text: 'Void', cls: 'status-grey' },
}

export const CONTRACT_EVENT_LABEL: Record<ContractEventType, string> = {
  created: 'Draft created',
  issued: 'Issued for signature',
  viewed: 'Opened by the client',
  provider_signed: 'Your signature applied',
  client_signed: 'Signed by the client',
  pdf_stored: 'Signed PDF stored',
  emailed: 'Emailed',
  drive_filed: 'Filed to Google Drive',
  voided: 'Voided',
}
