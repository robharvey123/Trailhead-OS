'use client'

import { useState } from 'react'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import { ResultLine, useBuildAction, type BuildActionResult } from './useBuildAction'

type Kind = 'redeploy' | 'rollback' | 'promote'

const COPY: Record<Kind, { button: string; title: string; description: string; confirm: string; variant: 'warning' | 'destructive'; phrase?: string }> = {
  redeploy: {
    button: 'Redeploy',
    title: 'Redeploy production?',
    description: 'Builds the live commit again, which picks up any env vars you changed in Vercel. The current site stays up until the new build is ready.',
    confirm: 'Redeploy',
    variant: 'warning',
  },
  rollback: {
    button: 'Roll back to this',
    title: 'Roll production back?',
    description:
      'The site switches to this older build straight away. New pushes to main then wait until you press Promote latest. Database changes made since are not undone.',
    confirm: 'Roll back',
    variant: 'destructive',
    phrase: 'roll back',
  },
  promote: {
    button: 'Promote',
    title: 'Make this build live?',
    description: 'Production switches to this build straight away, and new pushes to main go live as normal again.',
    confirm: 'Promote',
    variant: 'warning',
  },
}

export default function DeployControl({
  kind,
  deploymentId,
  label,
  summary,
  action,
  primary = false,
}: {
  kind: Kind
  deploymentId: string
  label?: string
  summary: string
  action: (id: string) => Promise<BuildActionResult>
  primary?: boolean
}) {
  const [open, setOpen] = useState(false)
  const { pending, result, run } = useBuildAction()
  const copy = COPY[kind]
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" className={`btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`} disabled={pending} onClick={() => setOpen(true)}>
        {pending ? 'Working...' : (label ?? copy.button)}
      </button>
      <ResultLine result={result} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={copy.title}
        description={copy.description}
        items={[summary]}
        itemsLabel="Build"
        confirmLabel={copy.confirm}
        variant={copy.variant}
        confirmPhrase={copy.phrase}
        confirmPhraseLabel={copy.phrase ? `Type "${copy.phrase}" to confirm` : undefined}
        loading={pending}
        onConfirm={() => run(() => action(deploymentId), () => setOpen(false))}
      />
    </div>
  )
}
