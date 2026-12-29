import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { recordAnalytics } from './helpers/analytics'
import { mockCatalog } from './helpers/catalog'
import { openPlannerAtTerm, selectTerm } from './helpers/planner'

// One finished search sends one `search_completed`.

const TERM_ONE = '2026-27 Term 1'
const TERM_TWO = '2026-27 Term 2'

const fixture = (code: string) => ({
  subject: 'ACCT',
  course_code: code,
  title: `Fixture ${code}`,
  credits: '3.00',
  academic_career: 'Undergraduate',
  terms: [
    ['2610', TERM_ONE],
    ['2620', TERM_TWO],
  ].map(([term_code, term_name]) => ({
    term_code,
    term_name,
    schedule: [
      {
        section: '--LEC (1)',
        meetings: [
          { time: 'Mo 9:30AM - 10:15AM', location: 'Room 101', instructor: 'Staff', dates: '' },
        ],
      },
    ],
  })),
})

const catalog = { '2026-27/ACCT': [fixture('1001'), fixture('1002'), fixture('2001')] }

const searchBox = (page: Page) => page.getByPlaceholder('Search by course code')

// Steps the paused page clock, letting the page render between steps.
async function advance(page: Page, ms: number) {
  for (let passed = 0; passed < ms; passed += 100) await page.clock.runFor(100)
}

async function openWithPausedClock(page: Page) {
  await page.clock.install()
  const sentEvents = await recordAnalytics(page)
  await openPlannerAtTerm(page, { term: TERM_ONE, catalog })
  await expect(page.getByText('Fixture 1001').first()).toBeVisible()
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
  return () => sentEvents('search_completed')
}

test('pauses while typing are one search, counted with its own results', async ({ page }) => {
  const searches = await openWithPausedClock(page)
  for (const text of ['ACCT', 'ACCT100', 'ACCT1001']) {
    await searchBox(page).fill(text)
    await advance(page, 1000)
  }
  expect(searches()).toEqual([])

  await advance(page, 1500)
  // Compares the whole event, so this fails if the search text is ever sent.
  expect(searches()).toEqual([{ results_count: 1, query_kind: 'code', has_other_filters: false }])
})

test('the same text counts again only after clearing the box', async ({ page }) => {
  const searches = await openWithPausedClock(page)
  const search = { results_count: 3, query_kind: 'text', has_other_filters: false }
  await searchBox(page).fill('fixture')
  await advance(page, 2500)
  expect(searches()).toEqual([search])

  await selectTerm(page, TERM_TWO)
  await advance(page, 2500)
  expect(searches()).toEqual([search])

  await searchBox(page).fill('')
  await searchBox(page).fill('fixture')
  await advance(page, 2500)
  expect(searches()).toEqual([search, search])
})

test('"View course details" is not a search, but typing afterwards is', async ({ page }) => {
  await page.addInitScript((term) => {
    localStorage.setItem(
      `schedule_${term}`,
      JSON.stringify({
        version: 3,
        enrollments: [
          {
            courseId: 'ACCT1001',
            course: { subject: 'ACCT', courseCode: '1001', title: 'Fixture 1001', terms: [] },
            selectedSections: [],
            color: 'bg-teal-700',
            isVisible: true,
            isInvalid: false,
          },
        ],
      })
    )
  }, TERM_ONE)
  const searches = await openWithPausedClock(page)
  await page.getByTitle('View course details').click()
  await advance(page, 2500)
  await expect(searchBox(page)).toHaveValue('ACCT1001')
  expect(searches()).toEqual([])

  await searchBox(page).fill('no such course')
  await advance(page, 2500)
  expect(searches()).toEqual([{ results_count: 0, query_kind: 'text', has_other_filters: false }])
})

test('other filters are noted, and changing one is not a new search', async ({ page }) => {
  const searches = await openWithPausedClock(page)
  const search = { results_count: 3, query_kind: 'text', has_other_filters: true }
  const undergraduate = page.getByRole('button', { name: 'Undergraduate', exact: true })
  await undergraduate.click()
  await searchBox(page).fill('fixture')
  await advance(page, 2500)
  expect(searches()).toEqual([search])

  await undergraduate.click()
  await advance(page, 2500)
  await expect(page.getByText('Fixture 1001').first()).toBeVisible()
  expect(searches()).toEqual([search])
})

test('a search typed while courses load waits for the real results', async ({ page }) => {
  await page.clock.install()
  const sentEvents = await recordAnalytics(page)
  const { promise, resolve: release } = Promise.withResolvers<void>()
  await mockCatalog(page, catalog, promise)
  await page.goto('/')
  await selectTerm(page, TERM_ONE)
  await searchBox(page).fill('ACCT1001')
  await advance(page, 2500)
  expect(sentEvents('search_completed')).toEqual([])

  release()
  await expect(page.getByText('Fixture 1001').first()).toBeVisible()
  await expect
    .poll(() => sentEvents('search_completed'))
    .toEqual([{ results_count: 1, query_kind: 'code', has_other_filters: false }])
})
