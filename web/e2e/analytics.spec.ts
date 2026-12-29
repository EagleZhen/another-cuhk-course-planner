import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { recordAnalytics } from './helpers/analytics'
import { mockCatalog } from './helpers/catalog'
import { openPlannerAtTerm, selectTerm } from './helpers/planner'

const TERM_ONE = '2026-27 Term 1'
const TERM_TWO = '2026-27 Term 2'

const fixture = (code: string, times = ['Mo 9:30AM - 10:15AM'], mondays = '7/9') => ({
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
    schedule: times.map((time, index) => ({
      section: `${'ABC'[index]}-LEC (${index + 1})`,
      meetings: [
        {
          time,
          location: 'Room 101',
          instructor: 'Staff',
          // Classes only clash on the same date.
          dates: time.startsWith('Mo') ? mondays : '8/9',
        },
      ],
    })),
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

const clashWarning = (page: Page) => page.getByTitle('Selected sections have time conflicts')

const cartCard = (page: Page, course: string) =>
  page.locator('[data-shopping-cart] .border-l-4').filter({ hasText: course })

// Picks a section in the search results, then adds the course or replaces it in the cart.
async function putInCart(page: Page, code: string, section: string) {
  await searchBox(page).fill(`ACCT${code}`)
  await expect(page.getByText('Showing 1 course')).toBeVisible()
  // Course cards sit inside the search panel, which is a card too.
  const card = page
    .locator('[data-course-search] [data-slot="card"] [data-slot="card"]')
    .filter({ hasText: `Fixture ${code}` })
  await card.getByText(`Fixture ${code}`).filter({ visible: true }).click()
  await card.getByRole('button', { name: `Section ${section}` }).click()
  await card.getByRole('button', { name: /^(Add to cart|Replace cart)$/ }).click()
}

// ACCT1002 clashes with the A and B sections of ACCT1001, but not with C.
async function openWithClash(page: Page) {
  const sentEvents = await recordAnalytics(page)
  await openPlannerAtTerm(page, {
    term: TERM_ONE,
    catalog: {
      '2026-27/ACCT': [
        fixture('1001', ['Mo 9:30AM - 10:15AM', 'Mo 9:45AM - 10:30AM', 'Tu 9:30AM - 10:15AM']),
        fixture('1002'),
      ],
    },
  })
  await putInCart(page, '1001', 'A-LEC (1)')
  await putInCart(page, '1002', 'A-LEC (1)')
  await expect(clashWarning(page)).toBeVisible()
  return sentEvents
}

test('the action that clears a clash is recorded', async ({ page }) => {
  const sentEvents = await openWithClash(page)

  await page.getByTitle('Next section').click()
  await expect(cartCard(page, 'ACCT1001')).toContainText('B-LEC')
  await page.getByTitle('Next section').click()
  await expect(clashWarning(page)).toBeHidden()

  await page.getByTitle('Previous section').click()
  await expect(clashWarning(page)).toBeVisible()
  await cartCard(page, 'ACCT1002').getByTitle('Hide course').click()
  await expect(clashWarning(page)).toBeHidden()

  await cartCard(page, 'ACCT1002').getByTitle('Show course').click()
  await expect(clashWarning(page)).toBeVisible()
  await cartCard(page, 'ACCT1002').getByTitle('Remove course').click()
  await expect(clashWarning(page)).toBeHidden()

  // Without a clash, the same actions clear nothing.
  await page.getByTitle('Next section').click()
  await expect(cartCard(page, 'ACCT1001')).toContainText('C-LEC')
  await cartCard(page, 'ACCT1001').getByTitle('Remove course').click()
  await expect(cartCard(page, 'ACCT1001')).toHaveCount(0)

  await expect
    .poll(() => sentEvents('conflict_cleared'))
    .toEqual([
      { method: 'section_cycling' },
      { method: 'course_hiding' },
      { method: 'course_removal' },
    ])
})

test('an action that leaves the clash gets no credit for a later change', async ({ page }) => {
  const sentEvents = await openWithClash(page)

  await page.getByTitle('Next section').click()
  await expect(cartCard(page, 'ACCT1001')).toContainText('B-LEC')
  await selectTerm(page, TERM_TWO)
  await expect(clashWarning(page)).toBeHidden()
  await selectTerm(page, TERM_ONE)
  await expect(clashWarning(page)).toBeVisible()

  await putInCart(page, '1001', 'C-LEC (3)')
  await expect(clashWarning(page)).toBeHidden()
  await expect.poll(() => sentEvents('conflict_cleared')).toEqual([{ method: 'cart_replacement' }])
})

test('replacing a course already in the cart is marked as an update', async ({ page }) => {
  const sentEvents = await openWithClash(page)
  await putInCart(page, '1001', 'C-LEC (3)')
  await expect
    .poll(() => sentEvents('course_added'))
    .toMatchObject([
      { course: 'ACCT1001', is_update: false },
      { course: 'ACCT1002', is_update: false },
      { course: 'ACCT1001', is_update: true },
    ])
})

test('jumping to a clash and toggling repeated weeks are recorded', async ({ page }) => {
  // They clash in week 1 only, so week 2 offers the jump.
  await page.clock.setFixedTime(new Date('2026-09-15T10:00:00+08:00'))
  const sentEvents = await recordAnalytics(page)
  await openPlannerAtTerm(page, {
    term: TERM_ONE,
    catalog: { '2026-27/ACCT': [fixture('1001', undefined, '7/9, 14/9'), fixture('1002')] },
  })
  await putInCart(page, '1001', 'A-LEC (1)')
  await putInCart(page, '1002', 'A-LEC (1)')

  await page.getByRole('button', { name: 'Review next conflict' }).click()
  await expect(page.getByText('Week 1 of 2')).toBeVisible()
  await expect.poll(() => sentEvents('conflict_week_jumped')).toHaveLength(1)

  const skipRepeats = page.getByRole('button', { name: 'Skip repeated weeks' })
  await skipRepeats.click()
  await skipRepeats.click()
  await expect
    .poll(() => sentEvents('repeat_weeks_toggled'))
    .toEqual([{ is_skipping: false }, { is_skipping: true }])
})
