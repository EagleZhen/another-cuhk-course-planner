import type { Page } from '@playwright/test'

// Call before opening the page. Returns a reader for the events named `event` sent so far.
export async function recordAnalytics(page: Page) {
  const sent: { event: string; properties?: Record<string, unknown> }[] = []
  await page.exposeFunction(
    'recordAnalyticsEvent',
    (event: string, properties?: Record<string, unknown>) => {
      sent.push({ event, properties })
    }
  )
  return (event: string) =>
    sent.filter((item) => item.event === event).map((item) => item.properties)
}
