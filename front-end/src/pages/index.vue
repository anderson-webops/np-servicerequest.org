<script setup lang="ts">
import type {
  BoardClaimManagementResponse,
  BoardItem,
  BoardItemCounts,
  BoardItemsPagination,
  BoardItemsResponse,
  BoardSortOrder,
} from '~/utils/board'
import type { BoardFormErrorState } from '~/utils/boardUi'
import type { SubmissionKind } from '~/utils/submissions'
import { withApiQuery } from '~/utils/api'
import { boardSortOptions, getBoardEndpoint, rememberBoardDeleteToken } from '~/utils/board'
import {
  getBoardApiErrorState,
  getBoardDetailPath,
} from '~/utils/boardUi'
import { consumePendingManagementClaim } from '~/utils/managementLink'
import { formatRelativeTime, getPostType, postTypeLinks } from '~/utils/postTypes'
import { areaSpecificServiceSites } from '~/utils/serviceDirectory'
import { submissionKinds } from '~/utils/submissions'

type BoardFilter = 'all' | SubmissionKind
const boardOriginStorageKey = 'np_sr_board_origin'
const boardOriginMaxAgeMs = 30 * 60 * 1000

definePageMeta({
  layout: 'home',
})

useSeoMeta({
  title: 'North Point YSA Service Board',
  description:
    'Post service projects, borrow requests, and lending offers on a live community board.',
})

const runtimeConfig = useRuntimeConfig()
const route = useRoute()
const router = useRouter()
const boardOptionsPanelId = useId()
const boardOptionsDialog = ref<HTMLDialogElement | null>(null)
const boardOptionsTrigger = ref<HTMLButtonElement | null>(null)
const boardOptionsOpen = ref(false)
const boardOptionsPosition = ref({ left: '1rem', top: '6rem' })

const hasHydrated = ref(false)
const boardHeading = ref<HTMLHeadingElement | null>(null)
let boardRequest: AbortController | undefined
const boardItems = ref<BoardItem[]>([])
const boardLoaded = ref(false)
const boardPending = ref(false)
const boardError = ref<BoardFormErrorState | null>(null)
const openOnly = ref(false)
const filtered = computed(() => Boolean(boardSearch.value) || boardFilter.value !== 'all' || openOnly.value)
const boardFilter = ref<BoardFilter>('all')
const boardSearch = ref('')
const boardSort = ref<BoardSortOrder>('recent-activity')
const boardOrigin = ref<{ lat: number, lng: number } | null>(null)
const boardGeoPending = ref(false)
const boardGeoError = ref('')
const boardCounts = ref<BoardItemCounts>({
  all: 0,
  [submissionKinds.service]: 0,
  [submissionKinds.itemRequest]: 0,
  [submissionKinds.itemLending]: 0,
})
const boardPagination = ref<BoardItemsPagination>({
  hasNextPage: false,
  hasPreviousPage: false,
  page: 1,
  pageSize: 6,
  totalItems: 0,
  totalPages: 1,
})
const managedItemPath = ref('')
const managementPending = ref(false)
const managementError = ref<BoardFormErrorState | null>(null)


const boardFilters = [
  { key: 'all' as const, label: 'All posts' },
  { key: submissionKinds.service, label: 'Service projects' },
  { key: submissionKinds.itemRequest, label: 'Borrow requests' },
  { key: submissionKinds.itemLending, label: 'Items to lend' },
]

const placeholderBoardCounts: BoardItemCounts = {
  all: 0,
  [submissionKinds.service]: 0,
  [submissionKinds.itemRequest]: 0,
  [submissionKinds.itemLending]: 0,
}

const boardUiReady = computed(() => hasHydrated.value && boardLoaded.value)
const displayBoardCounts = computed<BoardItemCounts>(() =>
  boardUiReady.value && !boardError.value
    ? boardCounts.value
    : placeholderBoardCounts,
)
const boardSummary = computed(() => {
  if (!boardUiReady.value || boardError.value)
    return ''

  const total = boardPagination.value.totalItems
  const noun = total === 1 ? 'post' : 'posts'

  return `${total} ${noun}`
})

const activeOptions = computed(() => [
  ...(boardSearch.value ? [{ label: boardSearch.value, name: 'search', clear: { query: '' } }] : []),
  ...(boardFilter.value === 'all' ? [] : [{ label: boardFilters.find(filter => filter.key === boardFilter.value)?.label, name: 'post type', clear: { filter: 'all' as const } }]),
  ...(openOnly.value ? [{ label: 'Open posts only', name: 'open posts only', clear: { openOnly: false } }] : []),
  ...(boardSort.value === 'recent-activity' ? [] : [{ label: boardSortOptions.find(option => option.value === boardSort.value)?.label, name: 'sort', clear: { sort: 'recent-activity' as const } }]),
])

function getQueryValue(value: unknown) {
  if (Array.isArray(value))
    return getQueryValue(value[0])

  return typeof value === 'string' ? value : ''
}

function parseBoardFilter(value: string): BoardFilter {
  return value === submissionKinds.service
    || value === submissionKinds.itemRequest
    || value === submissionKinds.itemLending
    ? value
    : 'all'
}

function parsePositivePage(value: string) {
  const parsedValue = Number.parseInt(value, 10)

  if (!Number.isFinite(parsedValue) || parsedValue < 1)
    return 1

  return parsedValue
}

function normalizeBoardSearch(value: string) {
  return value.trim().slice(0, 120)
}

function parseBoardSort(value: string): BoardSortOrder {
  return boardSortOptions.some(option => option.value === value)
    ? value as BoardSortOrder
    : 'recent-activity'
}

async function loadBoardItems() {
  boardRequest?.abort()
  boardRequest = new AbortController()
  const { signal } = boardRequest
  const searchParams = new URLSearchParams()
  searchParams.set('kind', boardFilter.value)
  searchParams.set('page', String(boardPagination.value.page))
  searchParams.set('pageSize', String(boardPagination.value.pageSize))
  searchParams.set('sort', boardSort.value)

  if (openOnly.value)
    searchParams.set('openOnly', 'true')

  if (boardSearch.value)
    searchParams.set('query', boardSearch.value)

  if (boardOrigin.value) {
    searchParams.set('lat', String(boardOrigin.value.lat))
    searchParams.set('lng', String(boardOrigin.value.lng))
  }
  const hasPrivateOrigin = searchParams.has('lat')
  const baseEndpoint = getBoardEndpoint(runtimeConfig.public.apiBaseUrl, 'items')
  const endpoint = hasPrivateOrigin
    ? baseEndpoint
    : withApiQuery(baseEndpoint, searchParams)

  boardPending.value = true
  boardError.value = null

  try {
    const response = await $fetch<BoardItemsResponse>(endpoint, {
      signal,
      ...(hasPrivateOrigin
        ? { body: Object.fromEntries(searchParams), method: 'POST' as const }
        : {}),
      credentials: 'include',
    })

    if (signal.aborted)
      return

    if (
      !response
      || !Array.isArray(response.items)
      || !response.counts
      || typeof response.counts !== 'object'
      || !response.pagination
      || typeof response.pagination !== 'object'
    ) {
      throw new TypeError('The board API returned an invalid response.')
    }

    boardCounts.value = response.counts
    boardPagination.value = response.pagination
    boardItems.value = response.items
  }
  catch (error) {
    if (!signal.aborted)
      boardError.value = getBoardApiErrorState(error, 'Unable to load posts right now.')
  }
  finally {
    if (!signal.aborted) {
      boardPending.value = false
      boardLoaded.value = true
    }
  }
}

async function claimBoardManagementLink(
  itemId: string,
  managementToken: string,
) {
  const endpoint = getBoardEndpoint(
    runtimeConfig.public.apiBaseUrl,
    `items/${itemId}/claim-management`,
  )
  managementPending.value = true
  managementError.value = null
  managedItemPath.value = ''

  try {
    const response = await $fetch<BoardClaimManagementResponse>(endpoint, {
      body: {
        token: managementToken,
      },
      credentials: 'include',
      method: 'POST',
    })

    rememberBoardDeleteToken(response.itemId, response.deleteToken)
    managedItemPath.value = getBoardDetailPath(response.itemId)
  }
  catch (error) {
    managementError.value = getBoardApiErrorState(error, 'Unable to use this management link.')
  }
  finally {
    managementPending.value = false

    await router.replace({
      hash: '#live-board',
      path: route.path,
      query: {
        ...route.query,
        filter: boardFilter.value === 'all' ? undefined : boardFilter.value,
        manageItem: undefined,
        manageToken: undefined,
        page:
          boardPagination.value.page > 1
            ? String(boardPagination.value.page)
            : undefined,
      },
    })
  }
}

function getResolutionBadgeLabel(item: BoardItem) {
  return item.resolutionStatus === 'fulfilled' ? 'Fulfilled' : 'Closed'
}

// A card shows at most four things: title, type, place, and age or status.
function getItemPlace(item: BoardItem) {
  return item.attributes.find(attribute => attribute.label === 'Where' || attribute.label === 'Neighborhood')?.value || ''
}

function syncBoardStateFromRoute() {
  let changed = false
  const nextBoardFilter = parseBoardFilter(getQueryValue(route.query.filter))
  const nextOpenOnly = getQueryValue(route.query.openOnly) === 'true'
  const nextBoardSearch = normalizeBoardSearch(getQueryValue(route.query.q))
  const requestedSort = parseBoardSort(getQueryValue(route.query.sort))
  const nextBoardSort = requestedSort === 'nearby' && !boardOrigin.value
    ? 'recent-activity'
    : requestedSort
  const nextPage = parsePositivePage(getQueryValue(route.query.page))

  if (boardFilter.value !== nextBoardFilter) {
    boardFilter.value = nextBoardFilter
    changed = true
  }

  if (openOnly.value !== nextOpenOnly) {
    openOnly.value = nextOpenOnly
    changed = true
  }

  if (boardSearch.value !== nextBoardSearch) {
    boardSearch.value = nextBoardSearch
    changed = true
  }

  if (boardSort.value !== nextBoardSort) {
    boardSort.value = nextBoardSort
    changed = true
  }

  if (boardPagination.value.page !== nextPage) {
    boardPagination.value = {
      ...boardPagination.value,
      page: nextPage,
    }
    changed = true
  }

  return changed
}

function persistBoardOrigin(origin: { lat: number, lng: number } | null) {
  try {
    if (origin) {
      window.sessionStorage.setItem(boardOriginStorageKey, JSON.stringify({
        ...origin,
        savedAt: Date.now(),
      }))
    }
    else {
      window.sessionStorage.removeItem(boardOriginStorageKey)
    }
  }
  catch {
    return
  }
}

function restoreBoardOrigin() {
  try {
    const rawOrigin = window.sessionStorage.getItem(boardOriginStorageKey)

    if (!rawOrigin)
      return

    const storedOrigin = JSON.parse(rawOrigin) as {
      lat?: unknown
      lng?: unknown
      savedAt?: unknown
    }
    const ageMs = Date.now() - Number(storedOrigin.savedAt)

    if (
      typeof storedOrigin.lat === 'number'
      && Number.isFinite(storedOrigin.lat)
      && Math.abs(storedOrigin.lat) <= 90
      && typeof storedOrigin.lng === 'number'
      && Number.isFinite(storedOrigin.lng)
      && Math.abs(storedOrigin.lng) <= 180
      && Number.isFinite(ageMs)
      && ageMs >= -30_000
      && ageMs <= boardOriginMaxAgeMs
    ) {
      boardOrigin.value = { lat: storedOrigin.lat, lng: storedOrigin.lng }
      return
    }

    persistBoardOrigin(null)
  }
  catch {
    persistBoardOrigin(null)
  }
}

function scrubPrivateBoardRoute() {
  const unusableNearby = route.query.sort === 'nearby' && !boardOrigin.value

  if (route.query.lat == null && route.query.lng == null && !unusableNearby)
    return

  void router.replace({
    hash: route.hash,
    path: route.path,
    query: {
      ...route.query,
      lat: undefined,
      lng: undefined,
      sort: unusableNearby ? undefined : route.query.sort,
    },
  })
}

async function pushBoardRouteState(nextState?: {
  filter?: BoardFilter
  openOnly?: boolean
  page?: number
  query?: string
  sort?: BoardSortOrder
}) {
  const nextFilter = nextState?.filter ?? boardFilter.value
  const nextOpenOnly = nextState?.openOnly ?? openOnly.value
  const nextPage = Math.max(nextState?.page ?? boardPagination.value.page, 1)
  const nextQuery = normalizeBoardSearch(nextState?.query ?? boardSearch.value)
  const nextSort = nextState?.sort ?? boardSort.value

  await router.push({
    hash: route.hash,
    path: route.path,
    query: {
      ...route.query,
      filter: nextFilter === 'all' ? undefined : nextFilter,
      lat: undefined,
      lng: undefined,
      openOnly: nextOpenOnly ? 'true' : undefined,
      page: nextPage > 1 ? String(nextPage) : undefined,
      q: nextQuery || undefined,
      sort: nextSort === 'recent-activity' ? undefined : nextSort,
    },
  })
}

function setBoardFilter(nextFilter: BoardFilter) {
  if (boardFilter.value === nextFilter && boardPagination.value.page === 1)
    return

  void pushBoardRouteState({
    filter: nextFilter,
    page: 1,
  })
}

async function changeBoardPage(nextPage: number) {
  const normalizedPage = Math.min(
    Math.max(nextPage, 1),
    boardPagination.value.totalPages,
  )

  if (normalizedPage === boardPagination.value.page)
    return

  await pushBoardRouteState({ page: normalizedPage })
  boardHeading.value?.focus({ preventScroll: true })
  boardHeading.value?.scrollIntoView({ block: 'start' })
}

async function clearOption(option: (typeof activeOptions.value)[number]) {
  await pushBoardRouteState({ ...option.clear, page: 1 })
  boardOptionsTrigger.value?.focus({ preventScroll: true })
}

async function enableBoardNearbySort() {
  if (!import.meta.client || !navigator.geolocation) {
    boardGeoError.value = 'Browser geolocation is not available here.'
    return
  }

  boardGeoPending.value = true
  boardGeoError.value = ''

  try {
    const position = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        maximumAge: boardOrigin.value ? 0 : 5 * 60 * 1000,
        timeout: 10 * 1000,
      })
    })

    if (!hasHydrated.value)
      return

    const routeAlreadyNearby = parseBoardSort(getQueryValue(route.query.sort)) === 'nearby'
      && boardPagination.value.page === 1
    boardOrigin.value = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    }
    persistBoardOrigin(boardOrigin.value)

    await pushBoardRouteState({
      page: 1,
      sort: 'nearby',
    })

    if (routeAlreadyNearby)
      await loadBoardItems()
  }
  catch {
    boardGeoError.value = 'Could not read your current location. Nearby sorting needs browser location access.'
  }
  finally {
    boardGeoPending.value = false
  }
}

function clearBoardOrigin() {
  boardOrigin.value = null
  boardGeoError.value = ''
  persistBoardOrigin(null)

  if (boardSort.value !== 'nearby' && boardPagination.value.page === 1) {
    void loadBoardItems()
    return
  }

  void pushBoardRouteState({
    page: 1,
    sort: boardSort.value === 'nearby' ? 'recent-activity' : boardSort.value,
  })
}

function setBoardSort(nextSort: BoardSortOrder) {
  if (nextSort === 'nearby' && !boardOrigin.value) {
    void enableBoardNearbySort()
    return
  }

  const currentRouteSort = parseBoardSort(getQueryValue(route.query.sort))

  if (currentRouteSort === nextSort && boardPagination.value.page === 1)
    return

  void pushBoardRouteState({
    page: 1,
    sort: nextSort,
  })
}

function handleBoardSortChange(event: Event) {
  const select = event.target

  if (!(select instanceof HTMLSelectElement))
    return

  const nextSort = parseBoardSort(select.value)
  select.value = boardSort.value
  setBoardSort(nextSort)
}

function positionBoardOptions() {
  if (!boardOptionsDialog.value?.open || !boardOptionsTrigger.value)
    return

  const trigger = boardOptionsTrigger.value.getBoundingClientRect()
  const panel = boardOptionsDialog.value.getBoundingClientRect()
  const gutter = 16
  boardOptionsPosition.value = {
    left: `${Math.max(gutter, Math.min(trigger.right - panel.width, window.innerWidth - panel.width - gutter))}px`,
    top: `${Math.max(gutter, Math.min(trigger.bottom + 8, window.innerHeight - panel.height - gutter))}px`,
  }
}

function openBoardOptions() {
  boardOptionsDialog.value?.showModal()
  boardOptionsOpen.value = true
  positionBoardOptions()
  boardOptionsDialog.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
}

function closeBoardOptions() {
  boardOptionsDialog.value?.close()
}

function handleBoardOptionsBackdrop(event: MouseEvent) {
  if (!boardOptionsDialog.value || event.target !== boardOptionsDialog.value)
    return

  const panel = boardOptionsDialog.value.getBoundingClientRect()
  if (event.clientX < panel.left || event.clientX > panel.right || event.clientY < panel.top || event.clientY > panel.bottom)
    closeBoardOptions()
}

function handleBoardOptionsKeydown(event: KeyboardEvent) {
  if (event.key !== 'Tab')
    return

  const controls = boardOptionsDialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')
  const first = controls?.[0]
  const last = controls?.[controls.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  }
  else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

useEventListener('resize', positionBoardOptions)
useEventListener('scroll', positionBoardOptions, { capture: true, passive: true })
useResizeObserver(boardOptionsDialog, positionBoardOptions)

onMounted(() => {
  hasHydrated.value = true
  restoreBoardOrigin()
  syncBoardStateFromRoute()
  scrubPrivateBoardRoute()
  const pendingManagementClaim = consumePendingManagementClaim()
  const manageItem = pendingManagementClaim?.itemId || getQueryValue(route.query.manageItem)
  const manageToken = pendingManagementClaim?.managementToken || getQueryValue(route.query.manageToken)

  if (manageItem && manageToken)
    void claimBoardManagementLink(manageItem, manageToken)

  void loadBoardItems()
})

onBeforeUnmount(() => {
  boardRequest?.abort()
  hasHydrated.value = false
})

watch(
  () => [
    getQueryValue(route.query.filter),
    getQueryValue(route.query.openOnly),
    getQueryValue(route.query.page),
    getQueryValue(route.query.q),
    getQueryValue(route.query.sort),
    getQueryValue(route.query.lat),
    getQueryValue(route.query.lng),
  ],
  () => {
    if (!hasHydrated.value)
      return

    const changed = syncBoardStateFromRoute()
    scrubPrivateBoardRoute()

    if (changed)
      void loadBoardItems()
  },
)
</script>

<template>
  <div class="home-page container container--narrow">
    <section id="live-board" class="live-board" aria-labelledby="live-board-heading">
      <div class="live-board__heading page-header">
        <div class="live-board__identity">
          <h1 id="live-board-heading" ref="boardHeading" tabindex="-1">Service Board</h1>
          <p class="live-board__summary" :class="{ 'sr-only': !boardItems.length }" aria-live="polite">
            {{ boardSummary }}
            <span v-if="boardPending && boardUiReady" class="sr-only">Refreshing...</span>
          </p>
        </div>
        <div class="board-options">
          <button
            ref="boardOptionsTrigger"
            class="button button--quiet board-options__trigger"
            type="button"
            aria-haspopup="dialog"
            :aria-controls="boardOptionsPanelId"
            :aria-expanded="boardOptionsOpen"
            @click="openBoardOptions"
          >
            <span class="i-carbon-filter" aria-hidden="true" />
            <span class="board-options__label">Filter and sort</span>
          </button>
          <dialog
            :id="boardOptionsPanelId"
            ref="boardOptionsDialog"
            class="board-options__dialog"
            :aria-labelledby="`${boardOptionsPanelId}-heading`"
            :style="boardOptionsPosition"
            @click="handleBoardOptionsBackdrop"
            @close="boardOptionsOpen = false"
            @keydown="handleBoardOptionsKeydown"
          >
            <div class="board-options__header">
              <h2 :id="`${boardOptionsPanelId}-heading`">Filter and sort</h2>
              <button class="button button--quiet board-options__close" type="button" aria-label="Close filters" @click="closeBoardOptions">
                <span class="i-carbon-close" aria-hidden="true" />
              </button>
            </div>
            <div class="board-options__panel">
              <div
                class="board-filters"
                role="group"
                aria-label="Post type"
              >
                <button
                  v-for="filter in boardFilters"
                  :key="filter.key"
                  :aria-pressed="boardFilter === filter.key"
                  class="board-filter"
                  type="button"
                  @click="setBoardFilter(filter.key)"
                >
                  <span class="board-filter__check i-carbon-checkmark" :class="{ 'board-filter__check--hidden': boardFilter !== filter.key }" aria-hidden="true" />
                  <span>{{ filter.label }}</span>
                  <span class="board-filter__count">{{ displayBoardCounts[filter.key] }}</span>
                </button>
              </div>

              <div class="board-toolbar__options">
                <label class="board-open">
                  <input
                    type="checkbox"
                    :checked="openOnly"
                    @change="pushBoardRouteState({ openOnly: !openOnly, page: 1 })"
                  >
                  Open posts only
                </label>
                <label class="board-sort">
                  <span>Sort</span>
                  <select
                    class="input"
                    :value="boardSort"
                    name="board_sort"
                    @change="handleBoardSortChange"
                  >
                    <option
                      v-for="option in boardSortOptions"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }}
                    </option>
                  </select>
                </label>

                <div class="board-location">
                  <button
                    class="button button--quiet"
                    :disabled="boardGeoPending"
                    type="button"
                    @click="enableBoardNearbySort"
                  >
                    <span aria-hidden="true" :class="boardOrigin ? 'i-carbon-location-filled' : 'i-carbon-location'" />
                    {{ boardGeoPending ? "Locating..." : boardOrigin ? "Refresh location" : "Use my location" }}
                  </button>
                  <button
                    v-if="boardOrigin"
                    class="button button--quiet"
                    type="button"
                    @click="clearBoardOrigin"
                  >
                    Clear location
                  </button>
                </div>
                <p v-if="boardGeoError" class="inline-note inline-note--error board-options__error" role="alert">
                  {{ boardGeoError }}
                </p>
              </div>
            </div>
          </dialog>
        </div>
      </div>

      <div v-if="activeOptions.length" class="board-options__active">
        <button
          v-for="option in activeOptions"
          :key="option.name"
          class="button button--small board-query"
          type="button"
          :aria-label="`Clear ${option.name}: ${option.label}`"
          @click="clearOption(option)"
        >
          <span>{{ option.label }}</span>
          <span class="i-carbon-close" aria-hidden="true" />
        </button>
      </div>

      <div v-if="managementPending || managedItemPath || managementError" class="board-notices">
        <p v-if="managementPending" role="status">Checking management link...</p>
        <p v-if="managedItemPath" class="inline-note inline-note--success" role="status">
          <NuxtLink :to="managedItemPath">Manage your post</NuxtLink>
        </p>
        <p
          v-if="managementError"
          class="inline-note inline-note--error"
          role="alert"
        >
          {{ managementError.message }} {{ managementError.detail }}
        </p>
      </div>

      <div v-if="!boardUiReady" class="board-list" role="status">
        <span class="sr-only">Loading the live board...</span>
        <div v-for="index in 6" :key="index" aria-hidden="true" class="board-row board-row--skeleton">
          <span class="skeleton skeleton--title" />
          <span class="skeleton skeleton--short" />
        </div>
      </div>

      <div
        v-else-if="boardError"
        class="board-empty inline-note--error"
        role="alert"
      >
        <p>{{ boardError.message }}</p>
        <p v-if="boardError.detail">{{ boardError.detail }}</p>
        <button class="button button--secondary" type="button" @click="loadBoardItems">
          Retry
        </button>
      </div>

      <div v-else-if="!boardItems.length && filtered" class="board-empty surface" role="status">
        <p>{{ boardSearch ? 'No posts match this search yet.' : 'No posts match these filters.' }}</p>
        <button
          class="button button--secondary"
          type="button"
          @click="pushBoardRouteState({ filter: 'all', openOnly: false, page: 1, query: '' })"
        >
          Show all posts
        </button>
      </div>

      <div v-else-if="!boardItems.length" class="board-empty">
        <div class="surface board-start">
          <p role="status">No posts yet</p>
          <NuxtLink
            v-for="postType in postTypeLinks"
            :key="postType.kind"
            class="board-row"
            prefetch-on="interaction"
            :to="postType.to"
          >
            <span class="row-icon" aria-hidden="true"><span :class="postType.icon" /></span>
            <span class="board-row__title">{{ postType.label }}</span>
            <span class="i-carbon-chevron-right board-row__chevron" aria-hidden="true" />
          </NuxtLink>
        </div>
        <section aria-labelledby="nearby-heading">
          <div class="nearby-heading">
            <h2 id="nearby-heading" class="section-title">Volunteer nearby</h2>
            <NuxtLink class="back-link" to="/service-directory">
              Directory
              <span class="i-carbon-chevron-right" aria-hidden="true" />
            </NuxtLink>
          </div>
          <DirectoryList :sites="areaSpecificServiceSites" compact />
        </section>
      </div>

      <ul v-else class="board-list">
        <li v-for="item in boardItems" :key="item.id">
          <NuxtLink
            class="board-row"
            :class="[getPostType(item.kind).tone, { 'board-row--resolved': item.resolutionStatus !== 'open' }]"
            prefetch-on="interaction"
            :to="getBoardDetailPath(item.id)"
          >
            <span class="row-icon" aria-hidden="true"><span :class="getPostType(item.kind).icon" /></span>
            <span class="board-row__content">
              <span class="board-row__title">{{ item.title }}</span>
              <span class="board-row__meta">
                <span class="board-row__type">{{ getPostType(item.kind).tag }}</span>
                <span v-if="getItemPlace(item)" class="board-row__place">{{ getItemPlace(item) }}</span>
                <span v-if="item.resolutionStatus !== 'open'">{{ getResolutionBadgeLabel(item) }}</span>
                <span v-else-if="boardSort === 'nearby' && item.distanceMiles != null">
                  {{ item.distanceMiles < 1 ? 'Under 1 mi' : `~${Math.round(item.distanceMiles)} mi` }}
                </span>
                <time v-else :datetime="item.createdAt" :title="formatRelativeTime(item.createdAt)">
                  <span class="sr-only">{{ formatRelativeTime(item.createdAt) }}</span>
                  <span aria-hidden="true">{{ formatRelativeTime(item.createdAt, Date.now(), 'narrow') }}</span>
                </time>
              </span>
            </span>
            <span aria-hidden="true" class="i-carbon-chevron-right board-row__chevron" />
          </NuxtLink>
        </li>
      </ul>

      <nav
        v-if="boardUiReady && !boardError && boardPagination.totalPages > 1"
        aria-label="Board pages"
        class="board-pagination"
      >
        <button
          class="button button--secondary"
          :disabled="boardPending || !boardPagination.hasPreviousPage"
          type="button"
          @click="changeBoardPage(boardPagination.page - 1)"
        >
          <span aria-hidden="true" class="i-carbon-chevron-left" />
          <span class="board-pagination__label">Previous page</span>
        </button>
        <p class="board-pagination__summary">
          Page {{ boardPagination.page }} of {{ boardPagination.totalPages }}
        </p>
        <button
          class="button button--secondary"
          :disabled="boardPending || !boardPagination.hasNextPage"
          type="button"
          @click="changeBoardPage(boardPagination.page + 1)"
        >
          <span class="board-pagination__label">Next page</span>
          <span aria-hidden="true" class="i-carbon-chevron-right" />
        </button>
      </nav>
    </section>
  </div>
</template>

<style scoped>
.live-board__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.live-board__identity {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.15rem 0.75rem;
}

.live-board__summary,
.board-start p {
  font-size: var(--text-sm);
  color: var(--site-subtle);
}

.board-options {
  flex: none;
}

.board-options__trigger {
  min-height: 2.5rem;
  gap: 0.375rem;
  padding-inline: 0.75rem;
  border-radius: 99rem;
  border-color: var(--card-border);
  background: var(--site-surface-strong);
}

.board-options__dialog {
  position: fixed;
  width: min(20rem, calc(100% - 2rem));
  max-width: none;
  max-height: calc(100dvh - 2rem);
  margin: 0;
  padding: 0.75rem;
  overflow: auto;
  border: 1px solid var(--card-border);
  border-radius: var(--radius-md);
  background: linear-gradient(var(--site-surface-strong), var(--site-surface-strong)), var(--site-bg-start);
  color: var(--site-text);
  box-shadow: var(--site-shadow-strong);
}

.board-options__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.25rem;
}

.board-options__header h2 {
  font-family: var(--font-serif);
  font-size: var(--text-lg);
}

.board-options__close {
  min-height: 2rem;
  width: 2rem;
  padding: 0;
  border-radius: var(--radius-sm);
}

.board-options__panel {
  display: grid;
  gap: 0.625rem;
}

.board-filters {
  display: grid;
  gap: 0.125rem;
}

.board-location {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.25rem;
}

.board-location .button {
  min-height: 2.25rem;
  padding: 0.35rem 0.4rem;
  font-weight: 600;
}

.board-toolbar__options {
  display: grid;
  gap: 0.5rem;
  padding-top: 0.625rem;
  border-top: 1px solid var(--divider);
}

.board-open {
  display: flex;
  align-items: center;
  min-height: 2.25rem;
  gap: 0.5rem;
  padding-inline: 0.5rem;
  font-size: var(--text-sm);
  cursor: pointer;
}

.board-open input {
  width: 1rem;
  height: 1rem;
  accent-color: var(--site-button-bg);
}

.board-sort {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  font-size: var(--text-sm);
  font-weight: 600;
}

.board-sort .input {
  min-width: 0;
  min-height: 2.25rem;
  padding: 0.35rem 0.5rem;
  border-radius: var(--radius-sm);
  font-size: var(--text-md);
  font-weight: 400;
}

.board-filter {
  display: grid;
  grid-template-columns: 1rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  min-height: 2.25rem;
  padding: 0.3rem 0.5rem;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--site-text);
  font: inherit;
  font-size: var(--text-sm);
  text-align: left;
  cursor: pointer;
}

.board-filter:hover:not(:disabled),
.board-filter:focus-visible,
.board-filter[aria-pressed='true'] {
  background: var(--site-accent-soft);
  color: var(--site-heading);
}

.board-filter[aria-pressed='true'] {
  font-weight: 700;
}

.board-filter__check--hidden {
  visibility: hidden;
}

.board-filter__count {
  color: var(--site-subtle);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

.board-options__error {
  font-size: var(--text-sm);
}

.board-options__active {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-bottom: 0.875rem;
}

.board-query {
  max-width: 100%;
  min-height: 2rem;
  gap: 0.375rem;
  padding: 0.375rem 0.625rem;
  border-radius: 99rem;
  background: var(--site-accent-soft);
  color: var(--site-link);
}

.board-query:hover {
  background: var(--site-accent-soft-strong);
}

.board-notices {
  margin-bottom: 1rem;
}

.board-list {
  display: grid;
  gap: 0.625rem;
  list-style: none;
  padding: 0;
  margin: 0;
}

.board-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.8rem;
  padding: 0.9375rem 1rem;
  border-radius: var(--radius-lg);
  color: var(--site-heading);
  text-decoration: none;
}

.board-list .board-row {
  background: var(--site-surface-strong);
  box-shadow: var(--site-shadow);
  border: 1px solid var(--card-border);
}

a.board-row:is(:hover, :focus-visible) {
  background: var(--site-accent-ghost);
  border-color: var(--site-border-strong);
}

.board-row__content {
  display: grid;
  gap: 0.15rem;
}

.board-row__title {
  font-size: var(--text-md);
  font-weight: 650;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.board-row__meta {
  display: flex;
  align-items: baseline;
  min-width: 0;
  color: var(--site-subtle);
  font-size: var(--text-xs);
}

.board-row__meta > * {
  flex: none;
  white-space: nowrap;
}

.board-row__meta > * + *::before {
  content: '·';
  margin-inline: 0.375rem;
}

.board-row__meta > .board-row__place {
  flex: 0 1 auto;
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}

.board-row__type {
  color: var(--kind);
  font-weight: 600;
}

.board-row__chevron {
  color: var(--site-subtle);
  font-size: 0.875rem;
}

.board-row--resolved .row-icon {
  color: var(--site-subtle);
  background: var(--site-surface-soft);
}

.board-row--skeleton {
  display: flex;
  flex-direction: column;
  align-items: start;
  gap: 0.6rem;
  padding: 1.2rem;
}

.skeleton {
  height: 1rem;
  width: 45%;
  border-radius: var(--radius-sm);
  background: var(--site-accent-soft);
}

.skeleton--short {
  height: 0.75rem;
  width: 30%;
}

.board-empty:is(.surface, [role='alert']) {
  display: grid;
  justify-items: start;
  gap: 0.75rem;
  padding: 1.25rem;
  border-radius: var(--radius-lg);
}

.board-start {
  display: grid;
  gap: 0.5rem;
  padding: 1rem;
}

.board-start p {
  margin-bottom: 0.25rem;
}

.board-start .board-row {
  padding: 0.75rem;
  background: var(--site-surface-soft);
  border: 1px solid var(--card-border);
  border-radius: var(--radius-md);
}

.nearby-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.25rem 0.5rem;
  margin-block: 1.5rem 0.75rem;
}

.nearby-heading .back-link {
  min-height: 2.5rem;
}

.board-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-top: 1rem;
}

.board-pagination__summary {
  font-size: var(--text-sm);
  color: var(--site-subtle);
  text-align: center;
}

@media (max-width: 30rem) {
  .board-list .board-row {
    gap: 0.625rem;
    padding-inline: 0.8rem;
  }

  .board-pagination__label {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    overflow: hidden;
    white-space: nowrap;
  }

  .board-pagination .button {
    width: 2.75rem;
    padding-inline: 0;
  }

  .live-board__summary {
    flex-basis: 100%;
  }
}

@media (max-width: 23rem) {
  .board-options__label {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    overflow: hidden;
    white-space: nowrap;
  }

  .board-options__trigger {
    width: 2.75rem;
    padding: 0;
  }

  .board-list .board-row {
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.5rem;
    padding-inline: 0.75rem;
  }

  .board-row__meta > * + *::before {
    margin-inline: 0.25rem;
  }

  .board-list .board-row__chevron {
    display: none;
  }
}
</style>
