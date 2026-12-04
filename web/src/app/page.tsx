'use client'

import { useState, useMemo, useEffect, useRef } from 'react'

// Proper hydration handling without suppressing warnings
import CourseSearch from '@/components/CourseSearch'
import WeeklyCalendar from '@/components/WeeklyCalendar'
import ShoppingCart from '@/components/ShoppingCart'
import StaleVersionNotice from '@/components/StaleVersionNotice'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Search, Archive, CirclePause } from 'lucide-react'
import {
  detectConflicts,
  enrollmentsToCalendarEvents,
  formatSyncTimestamp,
  getDeterministicColor,
  autoCompleteEnrollmentSections,
  getUnscheduledSections,
  parseSectionTypes,
  sortSectionsByPriority,
  updateExistingEnrollment,
  pruneReplacedTombstones,
  syncCart,
  extractAcademicYearCode,
  readStoredEnrollments,
  recordSeenChanges,
  recordSeenSections,
  diffEnrollment,
} from '@/lib/courseUtils'
import type {
  InternalCourse,
  CourseEnrollment,
  SectionType,
  InternalSection,
  SectionChange,
} from '@/lib/types'
import posthog from 'posthog-js'
import { analytics } from '@/lib/analytics'
import { getSubjectTitle } from '@/lib/subjectUtils'
import { TERMS_BY_YEAR } from '@/lib/generated/terms'
import { SCHEDULE_DATA_VERSION, DEFAULT_CURRENT_TERM, CURRENT_ACADEMIC_YEAR } from '@/lib/constants'
import { useCourseCatalog } from '@/hooks/useCourseCatalog'

// Color assignment is now handled in courseUtils.ts

// All terms across every published year; TermSelector splits them back by year.
const availableTerms = Object.values(TERMS_BY_YEAR).flat()

export default function Home() {
  // Reference to CourseSearch's setSearchTerm function
  const setSearchTermRef = useRef<((term: string, fromCourseDetails?: boolean) => void) | null>(
    null
  )

  // Current term state
  const [currentTerm, setCurrentTerm] = useState(DEFAULT_CURRENT_TERM)
  const selectedYear = extractAcademicYearCode(currentTerm)
  const catalog = useCourseCatalog(selectedYear)
  // Archived = any year other than the live one; its data is a frozen snapshot.
  const isArchivedYear = selectedYear !== CURRENT_ACADEMIC_YEAR

  const [courseEnrollments, setCourseEnrollments] = useState<CourseEnrollment[]>([])
  const [selectedSections, setSelectedSections] = useState<Map<string, string>>(new Map())
  const [selectedEnrollment, setSelectedEnrollment] = useState<string | null>(null)
  const [restoredTerm, setRestoredTerm] = useState<string | null>(null)
  // TODO(#146): rename to reflect these are toggled subject filters, not selected subjects
  const [selectedSubjects, setSelectedSubjects] = useState<Set<string>>(new Set())
  const [availableSubjects, setAvailableSubjects] = useState<string[]>([])
  const [showSelectedOnly, setShowSelectedOnly] = useState<boolean>(false)
  const [subjectSearchTerm, setSubjectSearchTerm] = useState('')
  const [isHydrated, setIsHydrated] = useState<boolean>(false)

  // Conflict resolution tracking
  const [lastResolutionMethod, setLastResolutionMethod] = useState<string | null>(null)

  // Term-specific subject filter persistence (session state only)
  const [subjectFiltersByTerm, setSubjectFiltersByTerm] = useState<Map<string, Set<string>>>(
    new Map()
  )
  const syncedKeysRef = useRef<Set<string>>(new Set())

  // Track hydration status and session start
  useEffect(() => {
    setIsHydrated(true)
  }, [])

  // Auto-restore schedule from localStorage when term changes (client-side only)
  useEffect(() => {
    // Only run after hydration to prevent SSR/client mismatch
    if (!isHydrated) return

    // Only a successful restore below marks the term restored. Clearing it first keeps a
    // failed one from leaving the previous term's mark in place.
    setRestoredTerm(null)

    try {
      const savedData = localStorage.getItem(`schedule_${currentTerm}`)
      if (savedData) {
        const parsedData = JSON.parse(savedData)

        const parsedSchedule = readStoredEnrollments(parsedData)
        if (parsedSchedule === null) {
          // Likely saved by a newer build. Keep it: an unrestored term is never saved over.
          posthog.captureException(new Error('Unreadable saved schedule'), {
            error_context: 'saved_schedule_restore',
            term: currentTerm,
            version: parsedData?.version,
          })
          setCourseEnrollments([])
          setSelectedSections(new Map())
          return
        }

        // Validate and migrate enrollment data
        const migratedSchedule = parsedSchedule
          .map((enrollment) => {
            const courseKey = `${enrollment.course.subject}${enrollment.course.courseCode}`

            // Migrate courseId if it's in old format (contains underscore + timestamp)
            let migratedCourseId = enrollment.courseId
            if (
              enrollment.courseId &&
              enrollment.courseId.includes('_') &&
              enrollment.courseId !== courseKey
            ) {
              console.log(`Migrating courseId: ${enrollment.courseId} → ${courseKey}`)
              migratedCourseId = courseKey
            }

            // Validate required fields
            if (!enrollment.course?.subject || !enrollment.course?.courseCode) {
              console.warn('⚠️ Invalid enrollment data, skipping:', enrollment)
              return null
            }

            return {
              ...enrollment,
              courseId: migratedCourseId, // Use migrated courseId
              color: getDeterministicColor(courseKey), // Regenerate color for consistency
              isVisible: enrollment.isVisible ?? true, // Default to visible if undefined
            }
          })
          .filter(Boolean) // Remove invalid enrollments

        setCourseEnrollments(migratedSchedule as CourseEnrollment[])
        console.debug(`Restored ${migratedSchedule.length} enrollments for ${currentTerm}`)
      } else {
        // No saved schedule for this term, start fresh
        setCourseEnrollments([])
      }
      // Clear section selections when switching terms
      setSelectedSections(new Map())

      // Restore subject filters from session state (term-specific)
      const termFilters = subjectFiltersByTerm.get(currentTerm) || new Set()
      setSelectedSubjects(termFilters)
      setRestoredTerm(currentTerm)
    } catch (error) {
      // Left unrestored, like unreadable data above: never delete what we failed to read.
      posthog.captureException(error, {
        error_context: 'saved_schedule_restore',
        term: currentTerm,
      })
      setCourseEnrollments([])
      setSelectedSubjects(new Set())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- subjectFiltersByTerm would cause infinite loop
  }, [currentTerm, isHydrated])

  // Save subject filters to session state whenever they change
  useEffect(() => {
    setSubjectFiltersByTerm((prev) => {
      const updated = new Map(prev)
      updated.set(currentTerm, selectedSubjects)
      return updated
    })
  }, [selectedSubjects, currentTerm])

  // Separate effect to migrate selectedEnrollment after enrollments are loaded
  useEffect(() => {
    if (selectedEnrollment && selectedEnrollment.includes('_') && courseEnrollments.length > 0) {
      const migratedEnrollment = courseEnrollments.find((enrollment) => {
        const oldCourseId = selectedEnrollment
        const courseKey = `${enrollment.course.subject}${enrollment.course.courseCode}`
        return oldCourseId.startsWith(courseKey + '_')
      })

      if (migratedEnrollment) {
        console.log(
          `Migrating selectedEnrollment: ${selectedEnrollment} → ${migratedEnrollment.courseId}`
        )
        setSelectedEnrollment(migratedEnrollment.courseId)
      } else {
        // Clear invalid selection
        setSelectedEnrollment(null)
      }
    }
  }, [courseEnrollments, selectedEnrollment])

  // Save only after this term's cart is restored. Until then, state may still hold the empty
  // initial cart or the previous term's, and saving it would delete or overwrite this one (#173).
  useEffect(() => {
    if (restoredTerm !== currentTerm) return

    try {
      if (courseEnrollments.length > 0) {
        const scheduleData = {
          version: SCHEDULE_DATA_VERSION,
          enrollments: courseEnrollments,
          savedAt: new Date().toISOString(),
        }
        localStorage.setItem(`schedule_${currentTerm}`, JSON.stringify(scheduleData))
        console.debug(`Saved ${courseEnrollments.length} enrollments for ${currentTerm}`)
      } else {
        // A restored cart that is empty now: the user removed its last course.
        localStorage.removeItem(`schedule_${currentTerm}`)
        console.debug(`Cleared empty schedule for ${currentTerm}`)
      }
    } catch (error) {
      console.error('Failed to save schedule:', error)
    }
  }, [courseEnrollments, currentTerm, restoredTerm])

  // Convert enrollments to calendar events with conflict detection
  const calendarEvents = useMemo(() => {
    // Generate events from enrollments
    const events = enrollmentsToCalendarEvents(courseEnrollments, currentTerm)

    // Detect conflicts and return
    return detectConflicts(events)
  }, [courseEnrollments, currentTerm])

  // Section details that changed since the user last saw them. Invalid enrollments surface
  // through the cart's banner/card instead, so they do not need a meeting-level diff.
  const sectionChanges = useMemo(() => {
    const map = new Map<string, SectionChange[]>()
    for (const enrollment of courseEnrollments) {
      if (enrollment.isInvalid) continue
      const changes = diffEnrollment(enrollment)
      if (changes.length > 0) map.set(enrollment.courseId, changes)
    }
    return map
  }, [courseEnrollments])

  // Track conflict resolution when conflicts are resolved after user actions
  useEffect(() => {
    const hasConflicts = calendarEvents.some((event) => event.hasConflict)

    // If we had a recent resolution method tracked and no conflicts remain, track successful resolution
    if (lastResolutionMethod && !hasConflicts) {
      analytics.conflictResolved(lastResolutionMethod)
      setLastResolutionMethod(null) // Reset after tracking
    }
  }, [calendarEvents, lastResolutionMethod])

  // Handle term change - localStorage will handle schedule restoration
  const handleTermChange = (newTerm: string) => {
    // Track term access for planning behavior analysis
    analytics.termAccessed(newTerm)

    setCurrentTerm(newTerm)
    // localStorage useEffect will automatically restore/clear schedule for new term
  }

  const handleToggleVisibility = (enrollmentId: string) => {
    // Check if there are conflicts and we're hiding a course (for conflict resolution tracking)
    const hasConflicts = calendarEvents.some((event) => event.hasConflict)
    const targetEnrollment = courseEnrollments.find((e) => e.courseId === enrollmentId)

    if (hasConflicts && targetEnrollment?.isVisible) {
      // Only track when hiding a visible course during conflicts
      setLastResolutionMethod('course_hiding')
    }

    // Track general visibility toggle behavior (regardless of conflicts)
    if (targetEnrollment) {
      const courseKey = `${targetEnrollment.course.subject}${targetEnrollment.course.courseCode}`
      const action = targetEnrollment.isVisible ? 'hidden' : 'shown'
      analytics.courseVisibilityToggled(courseKey, action)
    }

    setCourseEnrollments((prev) =>
      prev.map((enrollment) =>
        enrollment.courseId === enrollmentId
          ? { ...enrollment, isVisible: !enrollment.isVisible }
          : enrollment
      )
    )
  }

  const handleSelectEnrollment = (enrollmentId: string | null) => {
    setSelectedEnrollment(enrollmentId)
    // Container-level scrolling is handled by ShoppingCart component
    // No page-level scrolling needed for side-by-side layout
  }

  const handleScrollToCart = (enrollmentId: string) => {
    // Set selection (same as handleSelectEnrollment)
    setSelectedEnrollment(enrollmentId)

    // Scroll to shopping cart area (user-requested navigation)
    setTimeout(() => {
      const shoppingCartElement = document.querySelector('[data-shopping-cart]')
      if (shoppingCartElement) {
        shoppingCartElement.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        })
      }
    }, 100)
  }

  const handleShowCourseDetails = (courseCode: string) => {
    // Auto-populate search term and scroll to first course result
    if (setSearchTermRef.current) {
      setSearchTermRef.current(courseCode, true) // Pass true to indicate this is from course details
    }

    // Scroll to first course card with a slight delay to allow results to load
    setTimeout(() => {
      const firstCourseCard = document.querySelector(
        '[data-course-search] .space-y-3 > div:first-child'
      )
      if (firstCourseCard) {
        // Get the sticky header height to offset scroll position
        const stickyHeader = document.querySelector('[data-course-search-header]')
        const headerHeight = stickyHeader ? stickyHeader.getBoundingClientRect().height : 0
        const additionalPadding = 16 // Add some breathing room

        // Calculate target position accounting for sticky header
        const elementRect = firstCourseCard.getBoundingClientRect()
        const targetY = window.pageYOffset + elementRect.top - headerHeight - additionalPadding

        window.scrollTo({
          top: targetY,
          behavior: 'smooth',
        })
      } else {
        // Fallback to course search section if no results found yet
        const courseSearchElement = document.querySelector('[data-course-search]')
        if (courseSearchElement) {
          courseSearchElement.scrollIntoView({
            behavior: 'smooth',
            block: 'start',
          })
        }
      }
    }, 300) // Slightly longer delay to allow search debouncing and result rendering
  }

  const handleRemoveCourse = (enrollmentId: string) => {
    // Check if there are conflicts before removal (for conflict resolution tracking)
    const hasConflicts = calendarEvents.some((event) => event.hasConflict)
    if (hasConflicts) {
      setLastResolutionMethod('course_removal')
    }

    // Track general course removal behavior (regardless of conflicts)
    const targetEnrollment = courseEnrollments.find((e) => e.courseId === enrollmentId)
    if (targetEnrollment) {
      const courseKey = `${targetEnrollment.course.subject}${targetEnrollment.course.courseCode}`
      analytics.courseRemoved(courseKey, targetEnrollment.course.subject)
    }

    setCourseEnrollments((prev) =>
      prev.filter((enrollment) => enrollment.courseId !== enrollmentId)
    )
  }

  const handleSectionChange = (enrollmentId: string, sectionType: string, newSectionId: string) => {
    // Check if there are conflicts before section change (for conflict resolution tracking)
    const hasConflicts = calendarEvents.some((event) => event.hasConflict)
    if (hasConflicts) {
      setLastResolutionMethod('section_cycling')
    }

    setCourseEnrollments((prev) =>
      prev.map((enrollment) => {
        if (enrollment.courseId !== enrollmentId) return enrollment

        // Use smart auto-completion to handle section changes with hierarchical logic
        const updatedSections = autoCompleteEnrollmentSections(
          enrollment,
          sectionType as SectionType,
          newSectionId,
          enrollment.course,
          currentTerm
        )
        const removedSections = pruneReplacedTombstones(enrollment.removedSections, updatedSections)

        return recordSeenSections(
          {
            ...enrollment,
            selectedSections: updatedSections,
            removedSections,
            removedSectionsAcknowledged: removedSections
              ? enrollment.removedSectionsAcknowledged
              : undefined,
          },
          { onlyMissing: true }
        )
      })
    )
  }

  const handleDismissAllChanges = () => {
    setCourseEnrollments((prev) => prev.map(recordSeenChanges))
  }

  const handleAddCourse = (
    course: InternalCourse,
    termName: string,
    localSelections: Map<string, string>,
    noConflictActive: boolean
  ) => {
    const courseKey = `${course.subject}${course.courseCode}`

    // Convert local selections to actual section objects directly
    const sectionTypes = parseSectionTypes(course, termName)
    const selectedSectionsForCourse: InternalSection[] = []

    for (const [sectionType, sectionId] of localSelections) {
      const typeGroup = sectionTypes.find((tg) => tg.type === sectionType)
      if (typeGroup) {
        const section = typeGroup.sections.find((s) => s.id === sectionId)
        if (section) {
          selectedSectionsForCourse.push(section)
        }
      }
    }

    if (selectedSectionsForCourse.length === 0) {
      return // No valid sections selected
    }

    // localSelections is keyed in user-click order; canonicalize before storing
    const orderedSections = sortSectionsByPriority(selectedSectionsForCourse, course, termName)

    // Check if course is already enrolled
    const existingEnrollmentIndex = courseEnrollments.findIndex(
      (enrollment) =>
        enrollment.course.subject === course.subject &&
        enrollment.course.courseCode === course.courseCode
    )

    if (existingEnrollmentIndex >= 0) {
      // Update existing enrollment with new sections
      setCourseEnrollments((prev) =>
        prev.map((enrollment, index) =>
          index === existingEnrollmentIndex
            ? recordSeenSections(updateExistingEnrollment(enrollment, course, orderedSections), {
                onlyMissing: true,
              })
            : enrollment
        )
      )
    } else {
      // Add new enrollment
      const assignedColor = getDeterministicColor(courseKey)

      const newEnrollment: CourseEnrollment = {
        courseId: courseKey,
        course,
        selectedSections: orderedSections,
        color: assignedColor,
        isVisible: true,
      }

      setCourseEnrollments((prev) => [
        ...prev,
        recordSeenSections(newEnrollment, { onlyMissing: true }),
      ])
    }

    // Track course enrollment for product analytics
    analytics.courseAdded(
      `${course.subject}${course.courseCode}`,
      course.subject,
      termName,
      noConflictActive
    )

    // Clear global section selections for this course after adding/updating
    const newSectionsMap = new Map(selectedSections)
    Array.from(selectedSections.keys()).forEach((key) => {
      if (key.startsWith(`${courseKey}_`)) {
        newSectionsMap.delete(key)
      }
    })
    setSelectedSections(newSectionsMap)
  }

  useEffect(() => {
    if (catalog.status !== 'ready' || !catalog.scrapedAt || restoredTerm !== currentTerm) return

    const scrapedAt = catalog.scrapedAt
    const key = `${currentTerm}|${scrapedAt.toISOString()}`
    if (syncedKeysRef.current.has(key)) return
    syncedKeysRef.current.add(key)

    console.debug(`Syncing ${currentTerm} cart with catalog from ${scrapedAt.toISOString()}`)
    setCourseEnrollments((enrollments) =>
      syncCart(enrollments, catalog.courses, currentTerm, scrapedAt)
    )
  }, [currentTerm, restoredTerm, catalog.status, catalog.scrapedAt, catalog.courses])

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Data source notice — swapped out for the reference-mode bar on archived years.
          TODO: restore the "frequently synced" disclaimer once scrapes resume. */}
      {!isArchivedYear && (
        <div className="relative bg-orange-100 border-b border-orange-300 text-orange-900 text-xs text-center text-balance py-1.5 px-4">
          <p className="font-semibold">
            <CirclePause className="mr-1 inline h-3.5 w-3.5 -translate-y-px text-orange-600" />
            Data updates paused:{' '}
            <a
              href="http://rgsntl.rgs.cuhk.edu.hk/aqs_prd_applx/Public/tt_dsp_crse_catalog.aspx"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-orange-950"
            >
              CUHK&apos;s public course catalog
            </a>{' '}
            is under maintenance, with no end date announced yet.
          </p>
          {/* One sentence per line below sm, so the break falls between sentences */}
          <p>
            <span className="block sm:inline">Planning works as usual.</span>{' '}
            <span className="block sm:inline">
              If the data here differs, trust{' '}
              <a
                href="https://cusis.cuhk.edu.hk/"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-orange-950 font-semibold"
              >
                CUSIS
              </a>
              .
            </span>
          </p>
          {catalog.scrapedAt && (
            /* Pinned right only from xl: the centered message needs the timestamp's
               width clear on both sides, which narrower screens cannot give.
               TODO(#409): share with the other sync timestamps. */
            <div className="text-orange-800 xl:absolute xl:right-4 xl:top-1/2 xl:-translate-y-1/2">
              {/* Only the <time> waits for hydration, as in the filter panel: a
                  prerendered one is what iOS data detectors latch onto, and it would
                  wrap the placeholder. The line renders either way so the banner
                  cannot grow a row under xl, where this sits in flow. */}
              Last synced:{' '}
              {isHydrated ? (
                <time dateTime={catalog.scrapedAt.toISOString()}>
                  {formatSyncTimestamp(catalog.scrapedAt)}
                </time>
              ) : (
                'Loading…'
              )}
            </div>
          )}
        </div>
      )}

      {/* Reference-mode bar: sticky, global reminder while browsing a frozen, non-live year */}
      {isArchivedYear && (
        <div className="sticky top-0 z-40 border-b border-amber-300 bg-amber-50 text-amber-900 shadow-sm">
          <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 py-2 text-sm">
            <Archive className="h-4 w-4 flex-shrink-0 text-amber-600" />
            <span className="truncate">
              <span className="hidden sm:inline">
                Viewing <strong className="font-semibold">{currentTerm}</strong> — archived, for
                reference only
              </span>
              <span className="sm:hidden">
                Archived: <strong className="font-semibold">{currentTerm}</strong>
              </span>
            </span>
            <Button
              onClick={() => handleTermChange(DEFAULT_CURRENT_TERM)}
              className="h-auto gap-0 rounded-full bg-amber-600 px-3 py-1 text-xs text-white shadow-none hover:bg-amber-700 active:bg-amber-800"
            >
              <span>
                Back to current<span className="hidden sm:inline"> term</span>
              </span>
            </Button>
            {catalog.scrapedAt && (
              /* Pinned right from lg and hidden below, where the disclaimer banner
                 instead drops its timestamp onto its own line. The difference is
                 deliberate: this bar is sticky and CourseSearch's search header pins
                 itself beneath it with a hardcoded top offset, so a second row here
                 would slide that header under the bar. "Last synced" reads correctly
                 here too, since the bar already says the year is archived.
                 Positioned against the full-width bar, as on the banner.
                 TODO(#409): share with the other sync timestamps. */
              <div className="hidden text-xs text-amber-700 lg:absolute lg:right-4 lg:top-1/2 lg:block lg:-translate-y-1/2">
                Last synced:{' '}
                {isHydrated ? (
                  <time dateTime={catalog.scrapedAt.toISOString()}>
                    {formatSyncTimestamp(catalog.scrapedAt)}
                  </time>
                ) : (
                  'Loading…'
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="container mx-auto px-4 py-2">
        {/* Top Section - Calendar + Shopping Cart */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 max-w-7xl mx-auto mb-4">
          {/* Calendar (3/4 width - more space) */}
          <div className="lg:col-span-3">
            {/* isolate: contain the calendar's internal sticky-header z-index so it
                can't bleed over the page's sticky reference bar */}
            <div className="h-[800px] isolate">
              <WeeklyCalendar
                events={calendarEvents}
                unscheduledSections={getUnscheduledSections(courseEnrollments)}
                courseEnrollments={courseEnrollments}
                selectedTerm={currentTerm}
                availableTerms={availableTerms}
                selectedEnrollment={selectedEnrollment}
                onTermChange={handleTermChange}
                onToggleVisibility={handleToggleVisibility}
                onSelectEnrollment={handleSelectEnrollment}
              />
            </div>
          </div>

          {/* Shopping Cart (1/4 width - more compact) */}
          <div>
            <ShoppingCart
              courseEnrollments={courseEnrollments}
              calendarEvents={calendarEvents}
              selectedEnrollment={selectedEnrollment}
              currentTerm={currentTerm}
              onToggleVisibility={handleToggleVisibility}
              onRemoveCourse={handleRemoveCourse}
              onSelectEnrollment={handleSelectEnrollment}
              onSectionChange={handleSectionChange}
              onShowCourseDetails={handleShowCourseDetails}
              sectionChanges={sectionChanges}
              onDismissAllChanges={handleDismissAllChanges}
            />
          </div>
        </div>

        {/* Bottom Section - Course Search (Full Width) */}
        <div className="max-w-7xl mx-auto" data-course-search>
          <Card className="gap-0">
            <CardHeader>
              <div className="space-y-2">
                <div>
                  <CardTitle>Course catalog</CardTitle>
                </div>

                {/* Available subjects - Modern Toggle Interface */}
                <div className="space-y-2">
                  {/* Desktop layout: title and controls in one row */}
                  <SubjectFilterControls
                    layout="horizontal"
                    availableSubjects={availableSubjects}
                    selectedSubjects={selectedSubjects}
                    showSelectedOnly={showSelectedOnly}
                    subjectSearchTerm={subjectSearchTerm}
                    onToggleShowSelected={() => setShowSelectedOnly(!showSelectedOnly)}
                    onClearAll={() => {
                      setSelectedSubjects(new Set())
                      setSubjectSearchTerm('')
                    }}
                    onSubjectSearchChange={setSubjectSearchTerm}
                    className="hidden sm:flex"
                  />

                  {/* Mobile layout: title and controls stacked */}
                  <SubjectFilterControls
                    layout="vertical"
                    availableSubjects={availableSubjects}
                    selectedSubjects={selectedSubjects}
                    showSelectedOnly={showSelectedOnly}
                    subjectSearchTerm={subjectSearchTerm}
                    onToggleShowSelected={() => setShowSelectedOnly(!showSelectedOnly)}
                    onClearAll={() => {
                      setSelectedSubjects(new Set())
                      setSubjectSearchTerm('')
                    }}
                    onSubjectSearchChange={setSubjectSearchTerm}
                    className="sm:hidden"
                  />
                  <div className="flex gap-2 flex-wrap">
                    {availableSubjects.length > 0 ? (
                      (() => {
                        // Apply both search filter and selection filter
                        let subjectsToShow = availableSubjects

                        // Apply search filter first
                        if (subjectSearchTerm.trim()) {
                          subjectsToShow = subjectsToShow.filter((subject) =>
                            subject.toLowerCase().includes(subjectSearchTerm.toLowerCase().trim())
                          )
                        }

                        // Then apply selection filter if needed
                        if (showSelectedOnly) {
                          subjectsToShow = subjectsToShow.filter((subject) =>
                            selectedSubjects.has(subject)
                          )
                        }

                        if (subjectsToShow.length === 0) {
                          if (showSelectedOnly) {
                            return (
                              <div className="text-xs text-gray-500">
                                No subjects selected. Select some subjects or click &ldquo;Show
                                All&rdquo; to see available options.
                              </div>
                            )
                          } else if (subjectSearchTerm.trim()) {
                            return (
                              <div className="text-xs text-gray-500">
                                No subjects found matching &ldquo;{subjectSearchTerm}&rdquo;. Try a
                                different search term.
                              </div>
                            )
                          }
                        }

                        return subjectsToShow.map((subject) => (
                          <SubjectToggle
                            key={subject}
                            subject={subject}
                            isSelected={selectedSubjects.has(subject)}
                            onSubjectToggle={(subject: string) => {
                              const newSelection = new Set(selectedSubjects)
                              if (newSelection.has(subject)) {
                                newSelection.delete(subject)
                              } else {
                                newSelection.add(subject)
                              }
                              setSelectedSubjects(newSelection)

                              // Track subject exploration for UX optimization
                              analytics.subjectToggled(subject)
                            }}
                          />
                        ))
                      })()
                    ) : (
                      <div className="text-xs text-gray-500">Discovering subjects...</div>
                    )}
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <CourseSearch
                catalog={catalog}
                onAddCourse={handleAddCourse} // Event handler prop
                onRemoveCourse={handleRemoveCourse} // Event handler prop
                courseEnrollments={courseEnrollments} // Data prop / State prop
                currentTerm={currentTerm} // Data prop / State prop
                availableTerms={availableTerms} // Data prop
                onTermChange={handleTermChange} // Event handler prop
                selectedSections={selectedSections} // Data prop / State prop
                onSelectedSectionsChange={setSelectedSections} // Callback prop / State setter prop
                onScrollToCart={handleScrollToCart} // Scroll to cart handler prop (selection + scroll)
                onSearchControlReady={(setSearchTerm) => {
                  setSearchTermRef.current = setSearchTerm
                }} // Callback to get search control
                selectedSubjects={selectedSubjects} // Subject filter state
                onClearSubjects={() => setSelectedSubjects(new Set())}
                onAvailableSubjectsUpdate={setAvailableSubjects} // Available subjects callback
              />
            </CardContent>
          </Card>
        </div>

        {/* Inspired Footer */}
        <footer className="mt-16 mb-8 text-center">
          <div className="space-y-2">
            <div className="text-sm text-slate-400 italic font-light tracking-wide">
              <a
                href="https://www.youtube.com/watch?v=YS2KB_cFrTo"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-slate-600"
              >
                &ldquo;There&apos;s more to explore here.&rdquo;
              </a>
            </div>
            <div className="text-xs text-slate-500 font-medium">
              Crafted by{' '}
              <a
                href="https://www.youtube.com/@EagleZhen"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-600 hover:text-slate-900"
              >
                EZ
              </a>
            </div>
          </div>
        </footer>
      </div>

      {/* Inside the error boundary on purpose: it says this page loaded, so it must go
          when the page does. */}
      <StaleVersionNotice />
    </div>
  )
}

// Persistent Subject Filter Toggle Component
function SubjectToggle({
  subject,
  isSelected,
  onSubjectToggle,
}: {
  subject: string
  isSelected: boolean
  onSubjectToggle: (subject: string) => void
}) {
  const subjectTitle = getSubjectTitle(subject)
  const tooltip = isSelected
    ? `${subjectTitle} (click to remove filter)`
    : `${subjectTitle} (click to filter)`

  return (
    <Button
      variant={isSelected ? 'default' : 'outline'}
      size="sm"
      onClick={() => onSubjectToggle(subject)}
      className="h-6 px-2 text-xs font-mono font-normal border-1"
      title={tooltip}
    >
      {subject}
    </Button>
  )
}

// Reusable Subject Filter Controls Component
function SubjectFilterControls({
  layout = 'horizontal',
  availableSubjects,
  selectedSubjects,
  showSelectedOnly,
  subjectSearchTerm,
  onToggleShowSelected,
  onClearAll,
  onSubjectSearchChange,
  className,
}: {
  layout?: 'horizontal' | 'vertical'
  availableSubjects: string[]
  selectedSubjects: Set<string>
  showSelectedOnly: boolean
  subjectSearchTerm: string
  onToggleShowSelected: () => void
  onClearAll: () => void
  onSubjectSearchChange: (term: string) => void
  className?: string
}) {
  const isVertical = layout === 'vertical'
  const hasSubjects = selectedSubjects.size > 0 || availableSubjects.length > 0

  return (
    <div
      className={`${isVertical ? 'space-y-2' : 'text-sm font-medium text-gray-700 items-center gap-3'} ${className || ''}`}
    >
      <div className={`flex items-center gap-3 ${isVertical ? 'flex-col items-start' : ''}`}>
        <div className={isVertical ? 'text-sm font-medium text-gray-700' : ''}>
          Available subjects{' '}
          {availableSubjects.length > 0 &&
            `(${showSelectedOnly ? selectedSubjects.size : availableSubjects.length})`}
        </div>

        {/* Compact search input */}
        {hasSubjects && (
          <div className="relative w-32">
            <Search className="absolute left-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-gray-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Filter subjects"
              value={subjectSearchTerm}
              onChange={(e) => onSubjectSearchChange(e.target.value)}
              className="h-6 pl-6 pr-2 text-xs border border-gray-400 rounded focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-500 w-full shadow-sm hover:shadow-md focus:shadow-md transition-shadow"
            />
          </div>
        )}
      </div>

      {/* Show controls when subjects are selected OR when there are available subjects */}
      {hasSubjects && (
        <div className="flex items-center gap-1.5">
          <Button
            variant="text-action"
            size="sm"
            onClick={onToggleShowSelected}
            className="h-5 rounded px-1.5 text-xs font-normal"
            title={showSelectedOnly ? 'Show all subjects' : 'Show selected subjects only'}
          >
            {showSelectedOnly ? 'Show all' : 'Show selected only'}
          </Button>
          {selectedSubjects.size > 0 && (
            <Button
              variant="destructive"
              size="sm"
              onClick={onClearAll}
              className="h-5 px-2 text-xs font-normal cursor-pointer"
              title="Clear all subject filters and search"
            >
              Clear subjects
            </Button>
          )}
        </div>
      )}

      <div className="text-xs font-normal text-gray-500">
        Select subjects to narrow the catalog, or leave all unselected to search everything.
      </div>
    </div>
  )
}
