/** People lists: the teammate or contact editor, a working group's purpose and teammates panel, and a partner's contacts panel. */
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { TEAMMATE_EMAIL, TEAMMATES_MAX, WORKING_GROUP_TEXT_MAX } from '../domain.ts'
import type { Partnership, Teammate } from '../domain.ts'
import type { PartnerdsKey } from './locales.ts'
import css from './workspace.module.css'

type Translate = PropsLocale<'partnerds'>['t']

/** Which people list is being edited: a working group's teammates or a partner's contacts. */
export type PeopleKind = 'teammates' | 'contacts'
const WORDS = {
  teammates: { legend: 'teammates', name: 'teammateName', add: 'addTeammate', empty: 'noTeammates', nameRequired: 'teammateNameRequired' },
  contacts: { legend: 'contacts', name: 'contactName', add: 'addContact', empty: 'noContacts', nameRequired: 'contactNameRequired' },
} as const satisfies Record<PeopleKind, Record<string, PartnerdsKey>>

/** One teammate row as typed; blank fields are empty strings until the form saves. */
export interface TeammateDraft { id: string; name: string; role: string; email: string }

/** Start editing stored teammates.
 * @param teammates - Stored teammates.
 * @returns Drafts with empty strings for missing role and email.
 */
export function teammateDrafts(teammates: readonly Teammate[]): TeammateDraft[] {
  return teammates.map(item => ({ id: item.id, name: item.name, role: item.role ?? '', email: item.email ?? '' }))
}

/** Turn typed rows into people; wholly blank rows are dropped.
 * @param drafts - Rows as typed.
 * @param t - Translator for the problem text.
 * @param kind - Teammates or contacts, for the wording of a missing name.
 * @returns People, or the first problem to show.
 */
export function teammatesFrom(drafts: readonly TeammateDraft[], t: Translate, kind: PeopleKind = 'teammates'): Teammate[] | string {
  const teammates: Teammate[] = []
  for (const draft of drafts) {
    const [name, role, email] = [draft.name.trim(), draft.role.trim(), draft.email.trim()]
    if (!name && !role && !email) continue
    if (!name) return t(WORDS[kind].nameRequired)
    if (email && !TEAMMATE_EMAIL.test(email)) return t('teammateEmailInvalid', { name })
    teammates.push({ id: draft.id, name, role: role || null, email: email || null })
  }
  return teammates
}

interface TeammatesFieldProps {
  teammates: TeammateDraft[]
  onChange: (teammates: TeammateDraft[]) => void
  /** New row identifier. */
  newId: () => string
  disabled: boolean
  t: Translate
  kind?: PeopleKind
}

/** Editable list of teammates or contacts with name, role, and email.
 * @param props - Rows, change handler, identifier source, translator, and which people list this is.
 * @returns Fieldset of rows and an Add button.
 */
export function TeammatesField({ teammates, onChange, newId, disabled, t, kind = 'teammates' }: TeammatesFieldProps) {
  const words = WORDS[kind]
  const edit = (id: string, change: Partial<TeammateDraft>) => {
    onChange(teammates.map(item => item.id === id ? { ...item, ...change } : item))
  }
  return <fieldset className={css.teammates}>
    <legend>{t(words.legend)}</legend>
    {teammates.length === 0 && <p className={css.muted}>{t(words.empty)}</p>}
    {teammates.map((item, index) => <div className={css.teammateRow} key={item.id}>
      <Input aria-label={t(words.name)} placeholder={t(words.name)} value={item.name} maxLength={WORKING_GROUP_TEXT_MAX}
        autoFocus={index === teammates.length - 1 && !item.name && !item.role && !item.email}
        onChange={(event) => { edit(item.id, { name: event.target.value }) }} />
      <Input aria-label={t('teammateRole')} placeholder={t('teammateRole')} value={item.role} maxLength={WORKING_GROUP_TEXT_MAX}
        onChange={(event) => { edit(item.id, { role: event.target.value }) }} />
      <Input aria-label={t('teammateEmail')} placeholder={t('teammateEmail')} type="email" value={item.email} maxLength={WORKING_GROUP_TEXT_MAX}
        onChange={(event) => { edit(item.id, { email: event.target.value }) }} />
      <Button type="button" disabled={disabled} aria-label={t('removeTeammate', { name: item.name.trim() || t(words.name) })}
        onClick={() => { onChange(teammates.filter(other => other.id !== item.id)) }}>×</Button>
    </div>)}
    <Button type="button" disabled={disabled || teammates.length >= TEAMMATES_MAX}
      onClick={() => { onChange([...teammates, { id: newId(), name: '', role: '', email: '' }]) }}>{'+ ' + t(words.add)}</Button>
  </fieldset>
}

/** Purpose, meeting rhythm, and teammates of one working group.
 * @param props - Working group record and translator.
 * @returns Panel for the working group's page.
 */
export function WorkingGroupPanel({ partner, t }: { partner: Partnership; t: Translate }) {
  const group = partner.workingGroup
  if (!group) return null
  return <section className={css.panel} aria-label={t('internalGroup')}>
    <h2>{t('purpose')}</h2>
    <p>{partner.summary || t('purposeHelp')}</p>
    {group.meets && <p className={css.muted}>{t('meets')}: {group.meets}</p>}
    <h3>{t('teammates')} <span className={css.partnerCount}>{group.teammates.length}</span></h3>
    <PeopleList people={group.teammates} empty={t('noTeammates')} />
  </section>
}

interface RowEdit {
  busy: boolean
  text: string
  label: (item: Teammate) => string
  onEdit: (id: string) => void
}

/** Names with optional role and email link, or the empty text. */
function PeopleList({ people, empty, edit }: { people: readonly Teammate[]; empty: string; edit?: RowEdit }) {
  return people.length === 0 ? <p className={css.muted}>{empty}</p>
    : <ul className={css.teammateList}>{people.map(item => <li key={item.id}>
      <div className={css.personDetails}>
        <strong>{item.name}</strong>
        {item.role && <span>{item.role}</span>}
        {item.email && <a href={'mailto:' + item.email}>{item.email}</a>}
      </div>
      {edit && <Button className={css.editButton} aria-label={edit.label(item)} disabled={edit.busy}
        onClick={() => { edit.onEdit(item.id) }}>{edit.text}</Button>}
    </li>)}</ul>
}

interface ContactsPanelProps {
  partner: Partnership
  busy: boolean
  t: Translate
  onAdd: () => void
  onEdit: (contactId: string) => void
}

/** The people at one partner, offered by Partnerds Pal as call speakers.
 * @param props.partner - Partnership record whose contacts are shown.
 * @param props.busy - True while a save is in flight; disables the add and edit buttons.
 * @param props.t - Partnerds locale translate.
 * @param props.onAdd - Called when the Add contact button is pressed.
 * @param props.onEdit - Called with a contact id when its Edit button is pressed.
 * @returns Contacts panel for the partnership's page.
 */
export function ContactsPanel({ partner, busy, t, onAdd, onEdit }: ContactsPanelProps) {
  return <section className={css.panel} aria-label={t('contacts')}>
    <div className={css.panelHeading}>
      <h2>{t('contacts')} <span className={css.partnerCount}>{partner.contacts.length}</span></h2>
      <Button disabled={busy || partner.contacts.length >= TEAMMATES_MAX} onClick={onAdd}>{t('addContact')}</Button>
    </div>
    <PeopleList people={partner.contacts} empty={t('noContactsHelp')} edit={{
      busy, text: t('editShort'), label: item => t('editContactNamed', { name: item.name }), onEdit,
    }} />
  </section>
}
