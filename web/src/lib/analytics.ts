// PostHog Analytics - Privacy-First Value Tracking
// PostHog is initialized in instrumentation-client.ts
//
// Counts show what people do, not why.
// We check them when something breaks, before changing a feature, and when registration opens.
//
// Name events as thing + what happened, in snake_case: course_added, filter_cleared.
// Start yes/no properties with is_ or has_.
// If an event's meaning changes, give it a new name so old and new counts don't mix.

import posthog from 'posthog-js'
import type { UserFilterKey } from '@/lib/courseFilters'

declare global {
  interface Window {
    // Only browser tests set this, to see what the app sends (see e2e/helpers/analytics.ts).
    recordAnalyticsEvent?: (event: string, properties?: Record<string, unknown>) => void
  }
}

// Simple tracking helper using direct PostHog import
const track = (event: string, properties?: Record<string, unknown>) => {
  if (typeof window !== 'undefined') {
    // Without a key PostHog never starts, and capture() would log an error.
    if (posthog.__loaded) posthog.capture(event, properties)
    window.recordAnalyticsEvent?.(event, properties)
  }
}

export type ConflictFix =
  'section_cycling' | 'course_hiding' | 'course_removal' | 'cart_replacement'

export const analytics = {
  // === HYPOTHESIS 1: "App Helps People Plan Schedules" ===

  // Track section cycling → validates scheduling utility value
  // Key question: Is cycling feature worth maintaining vs simple dropdowns?
  sectionCycled: (course: string) => {
    track('section_cycled', { course })
  },

  // === HYPOTHESIS 2: "App Has Discovery/Browsing Value" ===

  // Track course viewing → measures exploration behavior
  // Key question: Are students browsing casually or with enrollment intent?
  // Only cards the student opens. Cards the app opens by itself aren't counted.
  courseViewed: (course: string, subject: string) => {
    track('course_viewed', { course, subject })
  },

  // Track enrollment → measures conversion from discovery to action (KEEP term for planning analysis)
  // Key decisions: Focus on discovery vs planning features? Which terms get enrollment activity?
  // `no_conflict_active`: was the no-conflict filter shaping the list at add time — the outcome signal.
  // `is_update`: the course was already in the cart ("Replace cart"). Missing on older events.
  courseAdded: (
    course: string,
    subject: string,
    termName: string,
    noConflictActive: boolean,
    isUpdate: boolean
  ) => {
    track('course_added', {
      course,
      subject,
      term: termName,
      no_conflict_active: noConflictActive,
      is_update: isUpdate,
    })
  },

  // Track search effectiveness → informs discovery method priority (search vs browse)
  // Key question: What result count range leads to successful course selection?
  // One per finished search. Replaces `search_used`, which counted one search several times.
  // The text itself is never sent, only whether it looks like a course code (has a digit).
  searchCompleted: (text: string, resultsCount: number, hasOtherFilters: boolean) => {
    track('search_completed', {
      results_count: resultsCount,
      query_kind: /\d/.test(text) ? 'code' : 'text',
      has_other_filters: hasOtherFilters,
    })
  },

  // Track shuffle usage → validates course discovery encouragement feature
  // Key question: Do users actually want randomized course discovery?
  // Key decision: Should randomization be default behavior vs manual feature?
  shuffleUsed: (totalCourses: number) => {
    track('shuffle_used', { total_courses: totalCourses })
  },

  // Track shuffle reset → measures shuffle satisfaction via reset rate
  // Key insight: Reset rate <30% = good shuffle, >70% = shuffle frustrating users
  // Key analysis: shuffle_reset/shuffle_used ratio reveals discovery effectiveness
  shuffleReset: () => {
    track('shuffle_reset')
  },

  // === UX OPTIMIZATION ===

  // Track subject exploration → reveals which subjects students actively seek/avoid
  // Key decision: Should subject filters be more prominent in navigation?
  subjectToggled: (subject: string) => {
    track('subject_toggled', { subject })
  },

  // Track chip-filter usage (day / credits / level / career) → which catalog facets students narrow by.
  // `level` = numeric course level (code's first digit); `career` = UG/PG. (Pre-#203, `level` carried career values, since split into `career`.)
  // Key questions: which levels/credits/days matter? Is the default career (UG) right?
  chipFilterToggled: (filter: UserFilterKey, value: string, action: 'add' | 'remove') => {
    track('chip_filter_toggled', { filter, value, action })
  },

  // Track the no-conflict filter → is it used when it can help, or toggled on an empty-cart no-op?
  // `enrolled_count`: the active cart it filters against (0 = no-op).
  noConflictFilterToggled: (action: 'add' | 'remove', enrolledCount: number) => {
    track('no_conflict_filter_toggled', { action, enrolled_count: enrolledCount })
  },

  // Clearing a whole filter dimension → is the summary ✕ used for recovery, or the panel's Clear?
  filterCleared: (filter: UserFilterKey, source: 'summary' | 'panel') => {
    track('filter_cleared', { filter, source })
  },

  // === COURSE MANAGEMENT BEHAVIOR ===

  // Track course visibility toggles → reveals organization patterns
  // Key questions: Is hiding primarily for conflict resolution or general organization?
  courseVisibilityToggled: (course: string, action: 'hidden' | 'shown') => {
    track('course_visibility_toggled', { course, action })
  },

  // Track course removal → reveals deletion patterns vs conflict resolution
  // Key questions: How often do users delete courses vs other management methods?
  courseRemoved: (course: string, subject: string) => {
    track('course_removed', { course, subject })
  },

  // === CONFLICT RESOLUTION ===

  // Track successful conflict resolution → validates core scheduling utility
  // Key question: Does conflict detection actually help users succeed?
  // Cross-analyze with general usage patterns above to understand conflict-specific behavior
  // Sent when an action clears the last clash. Fixing one of two isn't counted.
  // Replaces `conflict_resolved`, which sometimes credited the wrong action.
  conflictCleared: (method: ConflictFix) => {
    track('conflict_cleared', { method })
  },

  // Track "Review next conflict", shown when a clash is in another week than the one on screen
  // Key question: Do users need help finding clashes that only happen in some weeks?
  conflictWeekJumped: () => {
    track('conflict_week_jumped')
  },

  // === PLANNING BEHAVIOR ===

  // Track term switches → reveals active planning behavior patterns
  // Key questions: How often do users actively switch between terms?
  // Key decisions: Focus on current term UX vs multi-semester planning features?
  // Sent on every pick from the year or term menu, even the one already showing.
  // Picking a year sends that year's first term. Opening the page sends nothing.
  termAccessed: (termName: string) => {
    track('term_accessed', { term: termName })
  },

  // Track "Skip repeated weeks", which is on when the page opens
  // Key question: Is on the right default, or do users turn it off to see every week?
  repeatWeeksToggled: (isSkipping: boolean) => {
    track('repeat_weeks_toggled', { is_skipping: isSkipping })
  },

  // === SCHEDULE FINALIZATION ===

  // Track ICS export → curiosity metric to understand schedule export trends
  icsExported: () => {
    track('ics_exported')
  },

  // Track ICS undo file generation → measures import mistake frequency
  // Key questions: How often do users need to undo? Is the feature valuable?
  icsUndo: () => {
    track('ics_undo')
  },

  // Track screenshot export → curiosity metric to understand schedule export trends
  screenshotTaken: () => {
    track('screenshot_taken')
  },

  // === MOBILE DESKTOP NOTICE ===

  // Track how often the desktop-nudge modal shows → is it engagement or just friction?
  noticeShown: (version: string) => {
    track('notice_shown', { version })
  },

  // Track dismissals by how the notice was closed → tapping outside vs. using a button.
  noticeDismissed: (version: string, method: 'backdrop' | 'button') => {
    track('notice_dismissed', { version, method })
  },

  // Track the desktop-bridge action → the win we care about, plus Web Share vs. copy reach.
  noticeShared: (version: string, method: 'share' | 'copy') => {
    track('notice_shared', { version, method })
  },

  // === PERFORMANCE ===

  // Track course data loading performance → identifies real-world load times across user networks
  // Key questions: What's the P90 load time? Are failures common? Which subjects are bottlenecks?
  courseDataLoaded: (stats: {
    totalLoadTimeMs: number
    subjectCount: number
    successCount: number
    failedCount: number
    totalSizeKb: number
    slowestSubject: string
    slowestTimeMs: number
    avgTimeMs: number
  }) => {
    track('course_data_loaded', {
      total_load_time_ms: stats.totalLoadTimeMs,
      subject_count: stats.subjectCount,
      success_count: stats.successCount,
      failed_count: stats.failedCount,
      total_size_kb: stats.totalSizeKb,
      slowest_subject: stats.slowestSubject,
      slowest_time_ms: stats.slowestTimeMs,
      avg_time_ms: stats.avgTimeMs,
    })
  },

  // === DEPLOYS ===

  // A chunk failed to load and the one-shot reload fixed it — not an exception, since the
  // user saw a reload rather than a failure.
  // Named for what the error states, not why: ChunkLoadError covers both a chunk retired
  // by a deploy and a transient fetch failure. `build_id` separates them afterwards.
  // Fires when the navigation is issued, not when it lands, so a recovery that failed
  // still reports here; that failure surfaces separately as a ChunkLoadError exception.
  chunkLoadRecovered: () => {
    track('chunk_load_recovered')
  },
}
