/** `settings.locale` namespace dictionary (the Language row's copy). */

/** English dictionary; its keys define {@link SettingsLocaleKey}. */
export const en = {
  'language.title': 'Language',
} satisfies Record<string, string>

/** The settings.locale namespace key union. */
export type SettingsLocaleKey = keyof typeof en
