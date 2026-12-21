<script setup lang="ts">
import { getBoardApiErrorState } from '~/utils/boardUi'
import type {
  AdminActivityCounts,
  AdminActivityEntry,
  AdminKindCounts,
  AdminPagination,
  AdminReviewResponse,
  AdminReviewStatus,
  AdminSessionResponse,
  AdminSubmissionCounts,
  AdminSubmissionRecord,
  AdminSubmissionsResponse,
} from '~/utils/admin'
import type { SubmissionKind } from '~/utils/submissions'
import { getAdminEndpoint } from '~/utils/admin'
import { withApiQuery } from '~/utils/api'

interface FormErrorState {
  detail: string
  message: string
}

type ReviewFilter = 'all' | AdminReviewStatus
type KindFilter = 'all' | SubmissionKind
type ActivityFilter = 'all' | AdminActivityEntry['category']

const emptyCounts: AdminSubmissionCounts = {
  approved: 0,
  needsFollowUp: 0,
  pending: 0,
  rejected: 0,
  total: 0,
}

const emptyKindCounts: AdminKindCounts = {
  'all': 0,
  'item-lending': 0,
  'item-request': 0,
  'service-request': 0,
}

const emptyActivityCounts: AdminActivityCounts = {
  deletions: 0,
  moderation: 0,
  posts: 0,
  reports: 0,
  replies: 0,
  total: 0,
}

const emptyPagination: AdminPagination = {
  hasNextPage: false,
  hasPreviousPage: false,
  page: 1,
  pageSize: 1,
  totalItems: 0,
  totalPages: 1,
}

const reviewStatusLabels: Record<AdminReviewStatus, string> = {
  'pending': 'Pending',
  'approved': 'Approved',
  'needs-follow-up': 'Needs Follow-Up',
  'rejected': 'Rejected',
}

const reviewActionOptions = [
  { status: 'approved' as const, label: 'Approve' },
  { status: 'needs-follow-up' as const, label: 'Needs Follow-Up' },
  { status: 'rejected' as const, label: 'Reject + hide' },
  { status: 'pending' as const, label: 'Reset / restore' },
]

const kindLabels: Record<SubmissionKind, string> = {
  'service-request': 'Service projects',
  'item-request': 'Borrow requests',
  'item-lending': 'Lending offers',
}

definePageMeta({
  layout: 'home',
})

useSeoMeta({
  title: 'Admin review',
  description:
    'Review stored submissions with an admin key. This page is separate from normal board user accounts.',
})

const runtimeConfig = useRuntimeConfig()
const route = useRoute()
const router = useRouter()

const hasHydrated = ref(false)
const adminKeyInput = ref('')
const adminSessionActive = ref(false)
const authPending = ref(false)
const loadPending = ref(false)
const refreshPending = ref(false)
const authError = ref<FormErrorState | null>(null)
const dataError = ref<FormErrorState | null>(null)
const submissions = ref<AdminSubmissionRecord[]>([])
const activityEntries = ref<AdminActivityEntry[]>([])
const counts = ref<AdminSubmissionCounts>({ ...emptyCounts })
const kindCounts = ref<AdminKindCounts>({ ...emptyKindCounts })
const activityCounts = ref<AdminActivityCounts>({ ...emptyActivityCounts })
const submissionsPagination = ref<AdminPagination>({
  ...emptyPagination,
  pageSize: 6,
})
const activityPagination = ref<AdminPagination>({
  ...emptyPagination,
  pageSize: 8,
})
const reviewFilter = ref<ReviewFilter>('pending')
const kindFilter = ref<KindFilter>('all')
const activityFilter = ref<ActivityFilter>('all')
const adminKeyField = ref<HTMLInputElement | null>(null)

const reviewPending = reactive<Record<string, boolean>>({})
const reviewErrors = reactive<Record<string, FormErrorState | null>>({})
const reviewNotices = reactive<Record<string, string>>({})
const notesDrafts = reactive<Record<string, string>>({})

const isAuthenticated = computed(() => adminSessionActive.value)
const visibleSubmissions = computed(() => submissions.value)

const statusFilters = computed(() => [
  { key: 'all' as const, label: 'All', count: counts.value.total },
  { key: 'pending' as const, label: 'Pending', count: counts.value.pending },
  { key: 'approved' as const, label: 'Approved', count: counts.value.approved },
  {
    key: 'needs-follow-up' as const,
    label: 'Needs Follow-Up',
    count: counts.value.needsFollowUp,
  },
  { key: 'rejected' as const, label: 'Rejected', count: counts.value.rejected },
])

const kindFilters = computed(() => [
  { key: 'all' as const, label: 'All kinds', count: kindCounts.value.all },
  {
    key: 'service-request' as const,
    label: kindLabels['service-request'],
    count: kindCounts.value['service-request'],
  },
  {
    key: 'item-request' as const,
    label: kindLabels['item-request'],
    count: kindCounts.value['item-request'],
  },
  {
    key: 'item-lending' as const,
    label: kindLabels['item-lending'],
    count: kindCounts.value['item-lending'],
  },
])

const activityCategoryLabels: Record<Exclude<ActivityFilter, 'all'>, string> = {
  posts: 'Posts',
  replies: 'Replies',
  moderation: 'Moderation',
  deletions: 'Deletions',
  reports: 'Reports',
}

const filteredActivityEntries = computed(() => activityEntries.value)

const activityFilters = computed(() => {
  return [
    {
      key: 'all' as const,
      label: 'All activity',
      count: activityCounts.value.total,
    },
    ...Object.entries(activityCategoryLabels).map(([key, label]) => ({
      key: key as Exclude<ActivityFilter, 'all'>,
      label,
      count: activityCounts.value[key as Exclude<ActivityFilter, 'all'>],
    })),
  ]
})

function getQueryValue(value: unknown) {
  if (Array.isArray(value))
    return getQueryValue(value[0])

  return typeof value === 'string' ? value : ''
}

function parseReviewFilter(value: string): ReviewFilter {
  if (!value)
    return 'pending'

  if (value === 'all')
    return 'all'

  return reviewStatusLabels[value as AdminReviewStatus]
    ? (value as AdminReviewStatus)
    : 'pending'
}

function parseKindFilter(value: string): KindFilter {
  return kindLabels[value as SubmissionKind]
    ? (value as SubmissionKind)
    : 'all'
}

function parseActivityFilter(value: string): ActivityFilter {
  return activityCategoryLabels[value as Exclude<ActivityFilter, 'all'>]
    ? (value as Exclude<ActivityFilter, 'all'>)
    : 'all'
}

function parsePositivePage(value: string) {
  const parsedValue = Number.parseInt(value, 10)

  if (!Number.isFinite(parsedValue) || parsedValue < 1)
    return 1

  return parsedValue
}

function syncAdminStateFromRoute() {
  let changed = false
  const nextReviewFilter = parseReviewFilter(getQueryValue(route.query.review))
  const nextKindFilter = parseKindFilter(getQueryValue(route.query.kind))
  const nextActivityFilter = parseActivityFilter(
    getQueryValue(route.query.activity),
  )
  const nextSubmissionsPage = parsePositivePage(
    getQueryValue(route.query.submissionsPage),
  )
  const nextActivityPage = parsePositivePage(
    getQueryValue(route.query.activityPage),
  )

  if (reviewFilter.value !== nextReviewFilter) {
    reviewFilter.value = nextReviewFilter
    changed = true
  }

  if (kindFilter.value !== nextKindFilter) {
    kindFilter.value = nextKindFilter
    changed = true
  }

  if (activityFilter.value !== nextActivityFilter) {
    activityFilter.value = nextActivityFilter
    changed = true
  }

  if (submissionsPagination.value.page !== nextSubmissionsPage) {
    submissionsPagination.value = {
      ...submissionsPagination.value,
      page: nextSubmissionsPage,
    }
    changed = true
  }

  if (activityPagination.value.page !== nextActivityPage) {
    activityPagination.value = {
      ...activityPagination.value,
      page: nextActivityPage,
    }
    changed = true
  }

  return changed
}

async function pushAdminRouteState(nextState: {
  activityFilter?: ActivityFilter
  activityPage?: number
  kindFilter?: KindFilter
  reviewFilter?: ReviewFilter
  submissionsPage?: number
}) {
  const nextReviewFilter = nextState.reviewFilter ?? reviewFilter.value
  const nextKindFilter = nextState.kindFilter ?? kindFilter.value
  const nextActivityFilter = nextState.activityFilter ?? activityFilter.value
  const nextSubmissionsPage = Math.max(
    nextState.submissionsPage ?? submissionsPagination.value.page,
    1,
  )
  const nextActivityPage = Math.max(
    nextState.activityPage ?? activityPagination.value.page,
    1,
  )

  await router.push({
    hash: route.hash,
    path: route.path,
    query: {
      ...route.query,
      activity: nextActivityFilter === 'all' ? undefined : nextActivityFilter,
      activityPage: nextActivityPage > 1 ? String(nextActivityPage) : undefined,
      kind: nextKindFilter === 'all' ? undefined : nextKindFilter,
      review: nextReviewFilter === 'pending' ? undefined : nextReviewFilter,
      submissionsPage:
        nextSubmissionsPage > 1 ? String(nextSubmissionsPage) : undefined,
    },
  })
}

function formatSubmissionDate(value: string) {
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function formatStatusLabel(status: AdminReviewStatus) {
  return reviewStatusLabels[status]
}

function formatActivityCategory(category: AdminActivityEntry['category']) {
  return activityCategoryLabels[category]
}

function formatActivityAction(action: string) {
  if (action === 'board_item_created')
    return 'Post created'

  if (action === 'board_interaction_created')
    return 'Reply posted'

  if (action === 'submission_reviewed')
    return 'Review saved'

  if (action === 'board_item_hidden_by_admin')
    return 'Hidden from public board'

  if (action === 'board_item_restored_to_public')
    return 'Restored to public board'

  if (action === 'board_item_deleted')
    return 'Post deleted'

  if (action === 'board_interaction_deleted')
    return 'Reply deleted'

  if (action === 'board_item_reported')
    return 'Post reported'

  if (action === 'board_interaction_reported')
    return 'Reply reported'

  return action.replaceAll('_', ' ')
}

function getReviewButtonLabel(submissionId: string, baseLabel: string) {
  return reviewPending[submissionId] ? 'Saving…' : baseLabel
}

function clearAdminSession() {
  adminSessionActive.value = false
  counts.value = { ...emptyCounts }
  kindCounts.value = { ...emptyKindCounts }
  activityCounts.value = { ...emptyActivityCounts }
  submissionsPagination.value = {
    ...emptyPagination,
    pageSize: submissionsPagination.value.pageSize,
  }
  activityPagination.value = {
    ...emptyPagination,
    pageSize: activityPagination.value.pageSize,
  }
  activityEntries.value = []
  submissions.value = []
}

function seedReviewState(nextSubmissions: AdminSubmissionRecord[]) {
  for (const submission of nextSubmissions) {
    if (!(submission.id in reviewPending))
      reviewPending[submission.id] = false

    if (!(submission.id in reviewErrors))
      reviewErrors[submission.id] = null

    notesDrafts[submission.id] = submission.review.notes

    if (!(submission.id in reviewNotices))
      reviewNotices[submission.id] = ''
  }
}

async function loadAdminSubmissions(options?: {
  background?: boolean
}) {
  const searchParams = new URLSearchParams()
  searchParams.set('review', reviewFilter.value)
  searchParams.set('kind', kindFilter.value)
  searchParams.set('activityCategory', activityFilter.value)
  searchParams.set(
    'submissionsPage',
    String(submissionsPagination.value.page),
  )
  searchParams.set(
    'submissionsPageSize',
    String(submissionsPagination.value.pageSize),
  )
  searchParams.set(
    'activityPage',
    String(activityPagination.value.page),
  )
  searchParams.set(
    'activityPageSize',
    String(activityPagination.value.pageSize),
  )
  const endpoint = withApiQuery(
    getAdminEndpoint(runtimeConfig.public.apiBaseUrl, 'submissions'),
    searchParams,
  )
  if (!adminSessionActive.value)
    return

  const useBackgroundRefresh = Boolean(options?.background)

  if (useBackgroundRefresh)
    refreshPending.value = true
  else loadPending.value = true

  dataError.value = null

  try {
    const response = await $fetch<AdminSubmissionsResponse>(
      endpoint,
      {
        credentials: 'include',
      },
    )

    if (
      !response
      || !Array.isArray(response.activity)
      || !Array.isArray(response.submissions)
      || !response.counts
      || !response.kindCounts
      || !response.activityCounts
      || !response.activityPagination
      || !response.submissionsPagination
    ) {
      throw new TypeError('The admin API returned an invalid response.')
    }

    counts.value = response.counts
    kindCounts.value = response.kindCounts
    activityEntries.value = response.activity
    activityCounts.value = response.activityCounts
    activityPagination.value = response.activityPagination
    submissions.value = response.submissions
    submissionsPagination.value = response.submissionsPagination
    seedReviewState(response.submissions)
    adminKeyInput.value = ''
    authError.value = null
  }
  catch (error) {
    const errorState = getBoardApiErrorState(error, 'Unable to load admin submissions right now.')

    if (
      (error as { status?: number })?.status === 401
      || (error as { status?: number })?.status === 403
    ) {
      clearAdminSession()
      authError.value = errorState
      adminKeyInput.value = ''
      await nextTick()
      adminKeyField.value?.focus()
      return
    }

    dataError.value = errorState
  }
  finally {
    if (useBackgroundRefresh)
      refreshPending.value = false
    else loadPending.value = false
  }
}

async function submitAdminKey() {
  authPending.value = true
  authError.value = null

  try {
    const endpoint = getAdminEndpoint(runtimeConfig.public.apiBaseUrl, 'session')
    const response = await $fetch<AdminSessionResponse>(endpoint, {
      body: {
        adminKey: adminKeyInput.value,
      },
      credentials: 'include',
      method: 'POST',
    })

    if (!response.authenticated)
      throw new TypeError('The admin session was not established.')

    adminSessionActive.value = true
    adminKeyInput.value = ''
    await loadAdminSubmissions()
  }
  catch (error) {
    authError.value = getBoardApiErrorState(error, 'Unable to start an admin session right now.')
    clearAdminSession()
  }
  finally {
    authPending.value = false
  }
}

async function signOutAdmin() {
  try {
    await $fetch<AdminSessionResponse>(
      getAdminEndpoint(runtimeConfig.public.apiBaseUrl, 'session'),
      {
        credentials: 'include',
        method: 'DELETE',
      },
    )
  }
  finally {
    clearAdminSession()
    adminKeyInput.value = ''
    dataError.value = null
    authError.value = null
    await nextTick()
    adminKeyField.value?.focus()
  }
}

function setReviewFilter(nextFilter: ReviewFilter) {
  if (
    reviewFilter.value === nextFilter
    && submissionsPagination.value.page === 1
  ) {
    return
  }

  void pushAdminRouteState({
    reviewFilter: nextFilter,
    submissionsPage: 1,
  })
}

function setKindFilter(nextFilter: KindFilter) {
  if (kindFilter.value === nextFilter && submissionsPagination.value.page === 1)
    return

  void pushAdminRouteState({
    kindFilter: nextFilter,
    submissionsPage: 1,
  })
}

function setActivityFilter(nextFilter: ActivityFilter) {
  if (
    activityFilter.value === nextFilter
    && activityPagination.value.page === 1
  ) {
    return
  }

  void pushAdminRouteState({
    activityFilter: nextFilter,
    activityPage: 1,
  })
}

function changeSubmissionsPage(nextPage: number) {
  const normalizedPage = Math.min(
    Math.max(nextPage, 1),
    submissionsPagination.value.totalPages,
  )

  if (normalizedPage === submissionsPagination.value.page)
    return

  void pushAdminRouteState({
    submissionsPage: normalizedPage,
  })
}

function changeActivityPage(nextPage: number) {
  const normalizedPage = Math.min(
    Math.max(nextPage, 1),
    activityPagination.value.totalPages,
  )

  if (normalizedPage === activityPagination.value.page)
    return

  void pushAdminRouteState({
    activityPage: normalizedPage,
  })
}

async function saveReview(
  submission: AdminSubmissionRecord,
  status: AdminReviewStatus,
) {
  const endpoint = getAdminEndpoint(
    runtimeConfig.public.apiBaseUrl,
    `submissions/${submission.kind}/${submission.id}/review`,
  )
  const previousScrollY = import.meta.client ? window.scrollY : 0
  reviewPending[submission.id] = true
  reviewErrors[submission.id] = null
  reviewNotices[submission.id] = ''

  try {
    const response = await $fetch<AdminReviewResponse>(endpoint, {
      body: {
        notes: notesDrafts[submission.id] || '',
        status,
      },
      credentials: 'include',
      method: 'POST',
    })

    await loadAdminSubmissions({
      background: true,
    })
    await nextTick()

    if (import.meta.client) {
      const maxScrollTop = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        0,
      )
      window.scrollTo({
        top: Math.min(previousScrollY, maxScrollTop),
      })
    }

    reviewNotices[submission.id]
      = status === 'rejected'
        ? response.submission.board.publicState === 'hidden_by_admin'
          ? 'Rejected and hidden from the public board.'
          : 'Rejected. No linked public board item was hidden.'
        : status === 'pending'
          ? 'Review reset. Hidden item restored if it had only been hidden by rejection.'
          : `Saved as ${formatStatusLabel(status).toLowerCase()}.`
  }
  catch (error) {
    const errorState = getBoardApiErrorState(error, 'Unable to save that review right now.')

    if (
      (error as { status?: number })?.status === 401
      || (error as { status?: number })?.status === 403
    ) {
      clearAdminSession()
      authError.value = errorState
      dataError.value = null
      return
    }

    reviewErrors[submission.id] = errorState
  }
  finally {
    reviewPending[submission.id] = false
  }
}

onMounted(async () => {
  hasHydrated.value = true
  syncAdminStateFromRoute()

  try {
    const response = await $fetch<AdminSessionResponse>(
      getAdminEndpoint(runtimeConfig.public.apiBaseUrl, 'session'),
      {
        credentials: 'include',
      },
    )

    if (!response.authenticated)
      throw new TypeError('No active admin session.')

    adminSessionActive.value = true
    await loadAdminSubmissions()
  }
  catch {
    clearAdminSession()
    adminKeyField.value?.focus()
  }
})

watch(
  () => [
    getQueryValue(route.query.review),
    getQueryValue(route.query.kind),
    getQueryValue(route.query.activity),
    getQueryValue(route.query.submissionsPage),
    getQueryValue(route.query.activityPage),
  ],
  () => {
    if (!hasHydrated.value)
      return

    const changed = syncAdminStateFromRoute()

    if (changed && isAuthenticated.value) {
      void loadAdminSubmissions({
        background: true,
      })
    }
  },
)
</script>

<template>
  <div class="container admin-page" :class="{ 'auth-page': !isAuthenticated }">
    <header class="page-header">
      <h1>Admin review</h1>
      <button v-if="isAuthenticated" class="button button--secondary" type="button" @click="signOutAdmin">
        Sign out
      </button>
    </header>

    <section v-if="!isAuthenticated || authError || dataError" class="admin-panel surface">
      <div class="admin-form">
        <p v-if="authError" class="inline-note inline-note--error" role="alert">
          {{ authError.message }} {{ authError.detail }}
        </p>
        <p v-if="dataError" class="inline-note inline-note--error" role="alert">
          {{ dataError.message }} {{ dataError.detail }}
        </p>

        <form
          v-if="hasHydrated && !isAuthenticated"
          class="admin-form"
          @submit.prevent="submitAdminKey"
        >
          <label class="field">
            <span class="field__label">Admin key</span>
            <input
              ref="adminKeyField"
              v-model="adminKeyInput"
              autocomplete="off"
              name="admin_key"
              required
              spellcheck="false"
              type="password"
            >
          </label>

          <button class="button button--primary" :disabled="authPending" type="submit">
            {{ authPending ? "Checking key…" : "Sign in with admin key" }}
          </button>
          <p class="admin-session-note">Sessions expire after eight hours.</p>
        </form>

        <p v-else-if="!hasHydrated" class="inline-note" role="status">
          Loading admin tools…
        </p>
      </div>
    </section>

    <section v-if="isAuthenticated" class="admin-review">
      <div class="section-heading">
        <h2 class="section-title">Review queue</h2>
        <OverlayPanel label="Filter reviews">
          <template #icon>
            <span aria-hidden="true" class="i-carbon-filter" />
          </template>
          <div
            class="filter-strip"
            role="group"
            aria-label="Review status filters"
          >
            <button
              v-for="filter in statusFilters"
              :key="filter.key"
              :aria-pressed="reviewFilter === filter.key"
              class="filter-chip"
              type="button"
              @click="setReviewFilter(filter.key)"
            >
              <span>{{ filter.label }}</span>
              <strong>{{ filter.count }}</strong>
            </button>
          </div>

          <div
            class="filter-strip"
            role="group"
            aria-label="Submission type filters"
          >
            <button
              v-for="filter in kindFilters"
              :key="filter.key"
              :aria-pressed="kindFilter === filter.key"
              class="filter-chip"
              type="button"
              @click="setKindFilter(filter.key)"
            >
              <span>{{ filter.label }}</span>
              <strong>{{ filter.count }}</strong>
            </button>
          </div>
        </OverlayPanel>
      </div>
      <p class="admin-selection">
        {{ statusFilters.find(filter => filter.key === reviewFilter)?.label }}
        · {{ kindFilters.find(filter => filter.key === kindFilter)?.label }}
        · {{ submissionsPagination.totalItems }}
      </p>

      <p v-if="refreshPending" class="inline-note" role="status">
        Refreshing admin review results…
      </p>
      <div
        v-if="loadPending && !visibleSubmissions.length"
        class="admin-empty"
        role="status"
      >
        Loading admin submissions…
      </div>
      <div v-else-if="!visibleSubmissions.length" class="admin-empty">
        No matching submissions.
      </div>
      <div v-else class="admin-review__list">
        <article
          v-for="submission in visibleSubmissions"
          :key="submission.id"
          class="admin-card surface"
        >
          <header class="admin-card__header">
            <div>
              <p class="admin-card__kind">
                {{ submission.kindLabel }}
              </p>
              <h3>{{ submission.title }}</h3>
            </div>

            <div class="admin-card__meta">
              <span>{{ formatSubmissionDate(submission.createdAt) }}</span>
              <span
                class="admin-card__status"
                :data-status="submission.review.status"
              >
                {{ formatStatusLabel(submission.review.status) }}
              </span>
              <span
                class="admin-card__status admin-card__status--board"
                :data-status="submission.board.publicState"
              >
                {{ submission.board.publicStateLabel }}
              </span>
            </div>
          </header>

          <p v-if="submission.summary" class="admin-card__summary">{{ submission.summary }}</p>

          <details class="inline-options">
            <summary>Submission details</summary>
            <p class="admin-card__board-note">
              {{ submission.board.visibilityNote }}
              <span v-if="submission.board.itemId">Item ID: <code>{{ submission.board.itemId }}</code></span>
            </p>
            <dl class="admin-card__fields">
              <div
                v-for="entry in submission.fieldEntries"
                :key="`${submission.id}-${entry.label}`"
              >
                <dt>{{ entry.label }}</dt>
                <dd>{{ entry.value }}</dd>
              </div>
            </dl>
          </details>

          <label class="field field--wide">
            <span class="field__label">Admin notes</span>
            <textarea
              v-model="notesDrafts[submission.id]"
              rows="2"
            />
          </label>

          <div class="admin-card__actions">
            <p class="admin-card__action-note">
              Rejected posts stay in the review history.
            </p>
            <button
              v-for="action in reviewActionOptions"
              :key="`${submission.id}-${action.status}`"
              class="button button--secondary"
              :class="{
                'button--danger': action.status === 'rejected',
              }"
              :disabled="reviewPending[submission.id] || refreshPending"
              type="button"
              @click="saveReview(submission, action.status)"
            >
              {{ getReviewButtonLabel(submission.id, action.label) }}
            </button>
          </div>

          <p
            v-if="submission.review.reviewedAt"
            class="admin-card__reviewed-at"
          >
            Last reviewed
            {{ formatSubmissionDate(submission.review.reviewedAt) }}
          </p>
          <p
            v-if="reviewNotices[submission.id]"
            class="inline-note inline-note--success"
            role="status"
          >
            {{ reviewNotices[submission.id] }}
          </p>
          <p
            v-if="reviewErrors[submission.id]"
            class="inline-note inline-note--error"
            role="alert"
          >
            {{ reviewErrors[submission.id]?.message }}
            {{ reviewErrors[submission.id]?.detail }}
          </p>
        </article>
        <div v-if="submissionsPagination.totalPages > 1" class="admin-pagination">
          <button
            class="button button--secondary"
            :disabled="
              loadPending
                || refreshPending
                || !submissionsPagination.hasPreviousPage
            "
            type="button"
            @click="changeSubmissionsPage(submissionsPagination.page - 1)"
          >
            Newer
          </button>
          <span>Page {{ submissionsPagination.page }} of {{ submissionsPagination.totalPages }}</span>
          <button
            class="button button--secondary"
            :disabled="
              loadPending
                || refreshPending
                || !submissionsPagination.hasNextPage
            "
            type="button"
            @click="changeSubmissionsPage(submissionsPagination.page + 1)"
          >
            Older
          </button>
        </div>
      </div>
    </section>

    <section v-if="isAuthenticated" class="admin-review admin-review--activity">
      <div class="section-heading">
        <h2 class="section-title">Activity log</h2>
        <OverlayPanel label="Filter activity">
          <template #icon>
            <span aria-hidden="true" class="i-carbon-filter" />
          </template>
          <div class="filter-strip" role="group" aria-label="Activity filters">
            <button
              v-for="filter in activityFilters"
              :key="filter.key"
              :aria-pressed="activityFilter === filter.key"
              class="filter-chip"
              type="button"
              @click="setActivityFilter(filter.key)"
            >
              <span>{{ filter.label }}</span>
              <strong>{{ filter.count }}</strong>
            </button>
          </div>
        </OverlayPanel>
      </div>
      <p class="admin-selection">
        {{ activityFilters.find(filter => filter.key === activityFilter)?.label }}
        · {{ activityPagination.totalItems }}
      </p>

      <p v-if="refreshPending" class="inline-note" role="status">
        Refreshing activity log…
      </p>

      <div
        v-if="loadPending && !filteredActivityEntries.length"
        class="admin-empty"
        role="status"
      >
        Loading admin activity…
      </div>

      <div v-else-if="!filteredActivityEntries.length" class="admin-empty">
        No matching activity.
      </div>

      <div v-else class="admin-activity">
        <article
          v-for="entry in filteredActivityEntries"
          :key="entry.id"
          class="admin-activity__entry surface"
        >
          <div class="admin-activity__meta">
            <span class="admin-activity__category">{{
              formatActivityCategory(entry.category)
            }}</span>
            <span>{{ formatSubmissionDate(entry.createdAt) }}</span>
          </div>
          <div class="admin-activity__content">
            <p class="admin-activity__title">
              {{ formatActivityAction(entry.action) }}: {{ entry.title }}
            </p>
            <p class="admin-activity__detail">
              {{ entry.detail }}
            </p>
            <details class="inline-options">
              <summary>{{ entry.actor.label }}</summary>
              <p class="admin-activity__actor">
                <span v-if="entry.kind">
                  Kind: {{ kindLabels[entry.kind] }}</span>
                <span v-if="entry.visibilityState">
                  State: {{ entry.visibilityState }}</span>
                <span v-if="entry.submissionId">
                  Submission: <code>{{ entry.submissionId }}</code></span>
                <span v-if="entry.itemId">
                  Item: <code>{{ entry.itemId }}</code></span>
                <span v-if="entry.interactionId">
                  Reply: <code>{{ entry.interactionId }}</code></span>
              </p>
            </details>
          </div>
        </article>
        <div v-if="activityPagination.totalPages > 1" class="admin-pagination">
          <button
            class="button button--secondary"
            :disabled="
              loadPending
                || refreshPending
                || !activityPagination.hasPreviousPage
            "
            type="button"
            @click="changeActivityPage(activityPagination.page - 1)"
          >
            Newer
          </button>
          <span>Page {{ activityPagination.page }} of {{ activityPagination.totalPages }}</span>
          <button
            class="button button--secondary"
            :disabled="
              loadPending || refreshPending || !activityPagination.hasNextPage
            "
            type="button"
            @click="changeActivityPage(activityPagination.page + 1)"
          >
            Older
          </button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.container.admin-page:not(.auth-page) {
  max-width: var(--content-narrow);
}

.page-header,
.section-heading,
.admin-card__header,
.admin-activity__meta,
.admin-pagination {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem;
  align-items: center;
}

.admin-panel,
.admin-card,
.admin-activity__entry {
  padding: var(--page-surface-padding);
}

.admin-review,
.admin-review__list,
.admin-form,
.admin-card,
.admin-activity,
.admin-activity__entry,
.admin-activity__content {
  display: grid;
  gap: 0.875rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.admin-review--activity,
.admin-panel + .admin-review {
  margin-top: 1.75rem;
}

.admin-session-note,
.admin-selection,
.admin-card__kind,
.admin-card__meta,
.admin-card__action-note,
.admin-card__board-note,
.admin-activity__actor,
.admin-activity__meta,
.admin-card__reviewed-at,
.admin-card__fields dt,
.admin-pagination {
  color: var(--site-subtle);
  font-size: var(--text-sm);
}

.admin-selection {
  margin-top: -0.625rem;
}

.section-heading {
  font-size: var(--text-sm);
}

.filter-strip {
  display: grid;
  gap: 0.125rem;
}

.filter-strip + .filter-strip {
  padding-top: 0.75rem;
  border-top: 1px solid var(--divider);
}

.filter-chip {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
  padding: 0.45rem 0.75rem;
  min-height: 2.375rem;
  border-radius: var(--radius-sm);
  font-size: var(--text-sm);
  cursor: pointer;
}

.filter-chip:is(:hover, :focus-visible, [aria-pressed='true']) {
  background: var(--site-accent-soft);
  color: var(--site-heading);
}

.filter-chip[aria-pressed='true'] {
  font-weight: 700;
}

.admin-card h3 {
  margin-top: 0.15rem;
  font-size: var(--text-lg);
}

.admin-card__meta,
.admin-card__actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  align-items: center;
}

.admin-card__status,
.admin-activity__category {
  padding: 0.2rem 0.6rem;
  border-radius: 99rem;
  background: var(--site-accent-soft);
  color: var(--site-link);
  font-size: var(--text-xs);
  font-weight: 600;
}

.admin-card__status:is([data-status='approved'], [data-status='visible']) {
  background: var(--site-success-bg);
  color: var(--site-success-text);
}

.admin-card__status:is([data-status='rejected'], [data-status='hidden_by_admin']) {
  background: var(--site-error-bg);
  color: var(--site-error-text);
}

.admin-card__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: 0.75rem;
  margin-top: 0.75rem;
}

.admin-card__fields dt,
.admin-activity__title {
  font-weight: 600;
}

.admin-card textarea {
  min-height: 4.5rem;
}

.admin-card__action-note {
  flex-basis: 100%;
}

.admin-activity__content {
  gap: 0.375rem;
}

.admin-activity__actor {
  display: grid;
  gap: 0.25rem;
}

@media (max-width: 30rem) {
  .admin-card__actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .admin-card__action-note {
    grid-column: 1 / -1;
  }

  .admin-card__actions .button,
  .admin-pagination .button {
    padding-inline: 0.5rem;
  }
}
</style>
