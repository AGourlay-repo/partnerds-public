/** Saved partnership conversations, loaded when the History panel opens. */
import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Partnership } from '../domain.ts'
import type { MainProps } from './props.ts'
import css from './workspace.module.css'

interface ConversationSummary { id: string; title: string; archived?: boolean }

type Props = Pick<MainProps, 'actions' | 't' | 'listConversations' | 'archiveConversation'> & {
  partners: Partnership[]
  examples: boolean
  revision: number
}

/** List saved chats grouped by the partnership they belong to.
 * @param props - Explicit portfolio scope and conversation actions.
 * @returns Expandable history menu.
 */
export function ChatHistory({ partners, examples, revision, t, listConversations, archiveConversation, actions }: Props) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<{ partner: Partnership; chats: ConversationSummary[] }[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [changing, setChanging] = useState(false)

  useEffect(() => {
    if (!open) return
    let current = true
    setLoading(true)
    setError(false)
    void Promise.all(partners.map(async (partner) => {
      const raw = await listConversations(partner.id, examples, examples ? partner.name : undefined)
      return { partner, chats: JSON.parse(raw) as ConversationSummary[] }
    })).then((result) => {
      if (current) { setRows(result.filter(row => row.chats.length)); setLoading(false) }
    }).catch(() => {
      if (current) { setError(true); setLoading(false) }
    })
    return () => { current = false }
  }, [open, partners, examples, revision, listConversations])

  const toggleArchived = async (partner: Partnership, chat: ConversationSummary) => {
    setChanging(true)
    try {
      await archiveConversation(partner.id, examples, chat.id, !chat.archived, examples ? partner.name : undefined)
      actions.refreshConversations()
    } catch { setError(true) }
    finally { setChanging(false) }
  }

  return <details className={css.workspaceHistory} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('chatHistory')}</summary>
    {open && <div className={css.workspaceHistoryItems}>
      {error && <p role="alert">{t('chatHistoryError')}</p>}
      {loading && <p role="status">{t('loading')}</p>}
      {!error && !loading && !rows.length && <p>{t('chatHistoryEmpty')}</p>}
      {!loading && rows.map(({ partner, chats }) => <section key={partner.id}>
        <h3>{partner.name}</h3>
        {chats.map(chat => <div key={chat.id} className={css.historyRow}>
          {chat.archived ? <span>{chat.title || t('newConversation')}</span>
            : <Button onClick={() => actions.conversation(partner.id, chat.id)}>{chat.title || t('newConversation')}</Button>}
          <Button disabled={changing} aria-label={t(chat.archived ? 'restoreConversation' : 'archiveConversation', { name: chat.title || t('newConversation') })}
            onClick={() => { void toggleArchived(partner, chat) }}>{chat.archived ? '↩' : '↓'}</Button>
        </div>)}
      </section>)}
    </div>}
  </details>
}
