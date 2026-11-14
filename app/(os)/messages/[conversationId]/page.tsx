import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/ui/PageHeader'
import { BreadcrumbLabel } from '@/components/os/Breadcrumbs'
import { mockupFontVars } from '@/lib/fonts'
import MessageClient from './MessageClient'
import ChannelManageButton from '@/components/messaging/ChannelManageButton'
import { listPeople } from '@/lib/db/people'
import { listEngagements } from '@/lib/db/engagements'
import { normalizeMessage } from '../normalize'
import type { ChatMessage } from '../actions'

export const metadata = { title: 'Conversation' }

export const dynamic = 'force-dynamic'

const MSG_SELECT = 'id, sender_id, body, created_at, edited_at, deleted_at, attachments:chat_attachments(id, message_id, storage_path, file_name, mime_type, byte_size, width, height), mentions:chat_message_mentions(mentioned_person_id, person:people(id, full_name))'

export default async function ConversationPage({
  params,
  searchParams,
}: {
  params: Promise<{ conversationId: string }>
  searchParams: Promise<{ msg?: string }>
}) {
  const { conversationId } = await params
  const { msg } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // RLS returns the row only if the caller is a participant.
  const { data: conv } = await supabase
    .from('chat_conversations')
    .select('id, kind, name, default_engagement_id')
    .eq('id', conversationId)
    .maybeSingle()
  if (!conv) notFound()

  const [{ data: parts }, { data: directory }] = await Promise.all([
    supabase.from('chat_participants').select('user_id, role, joined_at, last_read_at').eq('conversation_id', conversationId),
    supabase.rpc('dm_directory'),
  ])
  const names = new Map<string, string>(((directory ?? []) as Array<{ id: string; display_name: string }>).map((d) => [d.id, d.display_name]))

  const me = (parts ?? []).find((p) => p.user_id === user.id)
  const amAdmin = me?.role === 'admin'
  const others = (parts ?? [])
    .filter((p) => p.user_id !== user.id)
    .map((p) => ({ userId: p.user_id as string, name: names.get(p.user_id as string) ?? 'User', lastReadAt: p.last_read_at as string }))

  const members = (parts ?? []).map((p) => ({
    userId: p.user_id as string,
    name: names.get(p.user_id as string) ?? 'User',
    role: p.role as string,
    joinedAt: p.joined_at as string,
  }))

  const title = conv.kind === 'channel' ? (conv.name ?? 'Channel') : (others[0]?.name ?? 'User')

  // Default: last 50. If arriving via a search result (?msg=), load a window
  // centred on that message so it's present to scroll to.
  let initialMessages: ChatMessage[] = []
  let target: { created_at: string } | null = null
  if (msg) {
    const { data: t } = await supabase.from('chat_messages').select('created_at').eq('id', msg).maybeSingle()
    target = t as { created_at: string } | null
  }
  if (target) {
    const [{ data: before }, { data: after }] = await Promise.all([
      supabase.from('chat_messages').select(MSG_SELECT).eq('conversation_id', conversationId).lte('created_at', target.created_at).order('created_at', { ascending: false }).limit(26),
      supabase.from('chat_messages').select(MSG_SELECT).eq('conversation_id', conversationId).gt('created_at', target.created_at).order('created_at', { ascending: true }).limit(25),
    ])
    initialMessages = [...((before ?? []) as unknown as ChatMessage[]).map(normalizeMessage).reverse(), ...((after ?? []) as unknown as ChatMessage[]).map(normalizeMessage)]
  } else {
    const { data: recent } = await supabase
      .from('chat_messages')
      .select(MSG_SELECT)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(50)
    initialMessages = ((recent ?? []) as unknown as ChatMessage[]).map(normalizeMessage).reverse()
  }

  const usersDirectory = ((directory ?? []) as Array<{ id: string; display_name: string }>).map((d) => ({ id: d.id, name: d.display_name }))

  // Active people for the @mention autocomplete (people RLS lets any authenticated user read).
  const people = (await listPeople({ activeOnly: true }, supabase).catch(() => []))
    .map((p) => ({ id: p.id, full_name: p.full_name }))

  // Engagements for the convert-to-task modal (non-terminal only).
  const engagements = (await listEngagements({ excludeTerminal: true }, supabase).catch(() => []))
    .map((e) => ({ id: e.id, name: e.name }))

  // Tasks already created from the loaded messages → "→ Created task" footers.
  // Most-recently-created task wins per message.
  const messageIds = initialMessages.map((m) => m.id)
  const initialCreatedTasks: Record<string, { id: string; title: string }> = {}
  if (messageIds.length > 0) {
    const { data: sourced } = await supabase
      .from('engagement_tasks')
      .select('id, title, source_message_id, created_at')
      .in('source_message_id', messageIds)
      .order('created_at', { ascending: true })
    for (const t of (sourced ?? []) as Array<{ id: string; title: string; source_message_id: string }>) {
      initialCreatedTasks[t.source_message_id] = { id: t.id, title: t.title }
    }
  }

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <BreadcrumbLabel segment={conversationId} label={conv.kind === 'channel' ? `# ${title}` : title} />
      {/* The header is capped to the panel's width so the action sits above the panel's right edge. */}
      <PageHeader
        className="max-w-[720px]"
        back={{ href: '/messages', label: 'Messages' }}
        title={conv.kind === 'channel' ? `# ${title}` : title}
        actions={
          conv.kind === 'channel' ? (
            <ChannelManageButton conversationId={conversationId} members={members} users={usersDirectory} isAdmin={amAdmin} meId={user.id} engagements={engagements} defaultEngagementId={(conv.default_engagement_id as string | null) ?? null} />
          ) : undefined
        }
      />
      {/* Height = viewport minus the shell chrome and the page header, so the thread scrolls inside the panel. */}
      <div className="panel flex h-[calc(100vh-248px)] max-w-[720px] flex-col overflow-hidden md:h-[calc(100vh-200px)]">
        <div className="min-h-0 flex-1">
          <MessageClient
            conversationId={conversationId}
            meId={user.id}
            kind={conv.kind as 'dm' | 'channel'}
            initialParticipants={others}
            initialMessages={initialMessages}
            people={people}
            engagements={engagements}
            defaultEngagementId={(conv.default_engagement_id as string | null) ?? null}
            conversationTitle={conv.kind === 'channel' ? `# ${title}` : `DM with ${title}`}
            initialCreatedTasks={initialCreatedTasks}
            highlightMessageId={target ? msg : undefined}
          />
        </div>
      </div>
    </div>
  )
}
