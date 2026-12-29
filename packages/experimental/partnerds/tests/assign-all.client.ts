/** Test helper that assigns every waiting goal and task in an agreement review the way a user taking every suggestion would. */
import { fireEvent, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'
import { en } from '../src/client/locales.ts'

/** Opens Assign tasks in a review and adds each suggested goal with the tasks matched to it, then every other task with no goal.
 * @param review - The review region.
 * @returns Resolves once every suggested goal and task is under Ready to add.
 */
export async function assignAll(review: HTMLElement): Promise<void> {
  fireEvent.click(within(review).getByRole('button', { name: en.assignTasks }))
  for (let step = 0; step < 100; step++) {
    if (within(review).queryByText(en.allAssigned)) return
    const form = within(review).getByRole('region', { name: en.assignTasks })
    await waitFor(() => { expect(within(form).getByRole<HTMLSelectElement>('combobox', { name: en.deliverable }).disabled).toBe(false) })
    const next = within(form).queryByRole('button', { name: en.skipGoal })
      ? within(form).getByRole('button', { name: /^Add goal/ })
      : within(form).getByRole('button', { name: /^Add the \d+ left without a goal$/ })
    fireEvent.click(next)
    await waitFor(() => { expect((next as HTMLButtonElement).disabled).toBe(false) })
  }
  throw new Error('Assign tasks did not finish')
}
