<script setup lang="ts">
import type { GeoPoint } from '../../../back-end/src/places'
import type { ServiceDirectorySearchResponse } from '~/utils/serviceDirectory'
import { getBoardApiErrorState } from '~/utils/boardUi'
import { findKnownPlace, getServiceDirectoryEndpoint, knownPlaces, searchAreaSpecificSites } from '~/utils/serviceDirectory'

definePageMeta({ layout: 'home' })

useSeoMeta({
  title: 'Local service search',
  description: 'Volunteer organizations and service opportunities near North Point.',
})

const runtimeConfig = useRuntimeConfig()
const input = ref('')
const radiusMiles = ref(40)
const query = ref('')
const browserOrigin = ref<GeoPoint | null>(null)
const geoPending = ref(false)
const geoError = ref('')
const providerPending = ref(false)
const providerError = ref('')
const providerResponse = ref<ServiceDirectorySearchResponse | null>(null)
const providerHeading = ref<HTMLElement | null>(null)
const place = computed(() => findKnownPlace(query.value))
const origin = computed(() => browserOrigin.value ?? place.value?.coordinates ?? null)
const pagination = computed(() => providerResponse.value?.pagination)
const provider = computed(() => providerResponse.value?.provider)
const areaResults = computed(() => searchAreaSpecificSites({
  origin: origin.value,
  query: query.value,
  radiusMiles: radiusMiles.value,
}))
let activeRequest: AbortController | undefined
let locationRequest = 0

async function searchOpportunities(page = 1, refresh = false) {
  activeRequest?.abort()
  activeRequest = new AbortController()
  const { signal } = activeRequest
  providerPending.value = true
  providerError.value = ''

  try {
    const response = await $fetch<ServiceDirectorySearchResponse>(
      getServiceDirectoryEndpoint(runtimeConfig.public.apiBaseUrl),
      {
        body: {
          lat: origin.value?.lat.toString(),
          lng: origin.value?.lng.toString(),
          page,
          pageSize: 6,
          provider: 'idealist',
          query: query.value,
          radiusMiles: radiusMiles.value,
          refresh: String(refresh),
        },
        method: 'POST',
        signal,
      },
    )

    if (!response?.pagination || !response.provider || !Array.isArray(response.results))
      throw new TypeError('Invalid search response.')

    if (!signal.aborted)
      providerResponse.value = response
  }
  catch (error) {
    if (!signal.aborted) {
      providerError.value = getBoardApiErrorState(error, 'Unable to load Idealist listings.').message
      providerResponse.value = null
    }
  }
  finally {
    if (!signal.aborted)
      providerPending.value = false
  }
}

function cancelLocationRequest() {
  locationRequest++
  geoPending.value = false
  geoError.value = ''
}

function search() {
  cancelLocationRequest()
  query.value = input.value.trim()
  if (query.value)
    browserOrigin.value = null
  void searchOpportunities()
}

function clearSearch() {
  input.value = ''
  browserOrigin.value = null
  search()
}

function useCurrentLocation() {
  if (!navigator.geolocation) {
    geoError.value = 'Location is unavailable. Enter a city instead.'
    return
  }

  const request = ++locationRequest
  geoPending.value = true
  geoError.value = ''
  navigator.geolocation.getCurrentPosition((position) => {
    if (request !== locationRequest)
      return

    geoPending.value = false
    browserOrigin.value = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    }
    input.value = ''
    query.value = ''
    void searchOpportunities()
  }, () => {
    if (request !== locationRequest)
      return

    geoPending.value = false
    geoError.value = 'Could not get your location. Enter a city instead.'
  }, { enableHighAccuracy: false, maximumAge: 5 * 60 * 1000, timeout: 10 * 1000 })
}

async function changePage(page: number) {
  await searchOpportunities(page)
  providerHeading.value?.focus()
}

onMounted(() => void searchOpportunities())
onBeforeUnmount(() => {
  locationRequest++
  activeRequest?.abort()
})
</script>

<template>
  <div class="container container--narrow">
    <header class="page-header">
      <NuxtLink class="back-link" to="/service-directory">
        <span class="i-carbon-arrow-left" aria-hidden="true" />
        Service directory
      </NuxtLink>
      <h1>Local service search</h1>
    </header>

    <form class="finder surface" role="search" aria-label="Volunteer opportunities" @submit.prevent="search">
      <div class="finder__fields">
        <input
          v-model="input"
          class="input"
          type="search"
          aria-label="City or keyword"
          placeholder="City or keyword"
          name="directory_location"
          autocomplete="off"
          list="service-areas"
          maxlength="160"
          @input="cancelLocationRequest"
        >
        <datalist id="service-areas">
          <option v-for="area in knownPlaces" :key="area.id" :value="area.label" />
        </datalist>
        <button class="button button--primary" type="submit" aria-label="Search opportunities">
          <span aria-hidden="true" class="i-carbon-search" />
        </button>
      </div>
      <div class="finder__actions">
        <button class="button button--quiet" type="button" :disabled="geoPending" @click="useCurrentLocation">
          <span aria-hidden="true" :class="browserOrigin ? 'i-carbon-location-filled' : 'i-carbon-location'" />
          {{ geoPending ? 'Locating...' : browserOrigin ? 'Refresh location' : 'Use my current location' }}
        </button>
        <button v-if="input || query || browserOrigin" class="button button--quiet" type="button" @click="clearSearch">
          Clear
        </button>
      </div>
      <p v-if="geoError" class="notice notice--error" role="alert">{{ geoError }}</p>
      <div v-if="origin" class="finder__scope">
        <select v-model.number="radiusMiles" class="input" name="directory_radius" aria-label="Search radius" @change="searchOpportunities()">
          <option v-for="step in 19" :key="step" :value="step * 5 + 5">
            {{ step * 5 + 5 }} mi
          </option>
        </select>
        <span role="status">from {{ place?.label || 'your location' }}</span>
      </div>
      <p v-else-if="query" class="finder__scope" role="status">Keyword: {{ query }}</p>
    </form>

    <section class="results" aria-labelledby="local-heading">
      <h2 id="local-heading" class="section-title">Local organizations</h2>
      <DirectoryList v-if="areaResults.length" :sites="areaResults" />
      <p v-else role="status">No local organizations found.</p>
    </section>

    <section
      v-if="providerPending || providerError || provider?.configured || providerResponse?.results.length"
      class="results"
      aria-labelledby="opportunities-heading"
      :aria-busy="providerPending"
    >
      <div class="results__heading">
        <h2 id="opportunities-heading" ref="providerHeading" tabindex="-1" class="section-title">Idealist opportunities</h2>
        <button
          v-if="provider?.configured || providerError"
          class="button button--quiet"
          type="button"
          :disabled="providerPending"
          @click="searchOpportunities(1, true)"
        >
          <span class="i-carbon-renew" aria-hidden="true" />
          {{ providerError ? 'Retry' : 'Refresh' }}
        </button>
      </div>
      <p v-if="providerPending" role="status">Searching...</p>
      <p v-else-if="providerError" class="notice notice--error" role="alert">{{ providerError }}</p>
      <template v-else-if="providerResponse">
        <p v-if="provider?.lastError" class="notice notice--error" role="alert">
          {{ providerResponse.results.length ? 'Showing saved results. Idealist could not refresh.' : 'Idealist is unavailable.' }}
        </p>
        <p v-else-if="!providerResponse.results.length" role="status">No opportunities found.</p>
        <article v-for="result in providerResponse.results" :key="result.id" class="opportunity surface">
          <h3><a :href="result.opportunityUrl" rel="noreferrer" target="_blank">{{ result.title }}</a></h3>
          <p>{{ result.organizationName }}</p>
          <p>
            {{ result.locationLabel }}
            <span v-if="result.distanceMiles != null"> · {{ result.distanceMiles.toFixed(1) }} mi away</span>
            <span v-if="result.locationType === 'REMOTE' && !result.locationLabel.toLowerCase().includes('remote')"> · Remote</span>
            <span v-if="result.locationType === 'HYBRID' && !result.locationLabel.toLowerCase().includes('hybrid')"> · Hybrid</span>
            <span v-if="result.isRecurring"> · Recurring</span>
          </p>
          <details class="inline-options">
            <summary>Details</summary>
            <p v-if="result.summary">{{ result.summary }}</p>
            <p v-if="result.areasOfFocus.length || result.functionTags.length">
              {{ [...result.areasOfFocus, ...result.functionTags].join(', ') }}
            </p>
            <a v-if="result.applyUrl" :href="result.applyUrl" rel="noreferrer" target="_blank">Apply</a>
          </details>
        </article>
        <nav v-if="pagination && pagination.totalPages > 1" class="results__pages" aria-label="Opportunity pages">
          <button class="button button--secondary" :disabled="!pagination.hasPreviousPage" type="button" aria-label="Previous page" @click="changePage(pagination.page - 1)">
            <span class="i-carbon-chevron-left" aria-hidden="true" />
          </button>
          <span>Page {{ pagination.page }} of {{ pagination.totalPages }}</span>
          <button class="button button--secondary" :disabled="!pagination.hasNextPage" type="button" aria-label="Next page" @click="changePage(pagination.page + 1)">
            <span class="i-carbon-chevron-right" aria-hidden="true" />
          </button>
        </nav>
      </template>
    </section>
  </div>
</template>

<style scoped>
.finder {
  display: grid;
  gap: 0.375rem;
  padding: 1rem 1rem 0.625rem;
}

.finder__fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 2.75rem;
  gap: 0.5rem;
}

.finder__fields .button {
  padding: 0;
}

.finder__scope {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding-bottom: 0.375rem;
}

.finder__scope select {
  width: auto;
  flex: none;
  padding-inline: 0.5rem;
}

.finder__actions,
.results__heading,
.results__pages {
  display: flex;
  gap: 0.25rem;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
}

.finder__actions {
  margin-inline: -0.625rem;
}

.finder__scope,
.results__pages,
.opportunity {
  font-size: var(--text-sm);
  color: var(--site-subtle);
  overflow-wrap: anywhere;
}

.results {
  display: grid;
  gap: 0.75rem;
  margin-top: 1.5rem;
}

.opportunity {
  padding: 1rem 1rem 0.5rem;
}

.opportunity h3 {
  margin-bottom: 0.375rem;
  font-size: var(--text-md);
}

.opportunity details[open] {
  display: grid;
  gap: 0.625rem;
  padding-bottom: 0.5rem;
  color: var(--site-text);
}
</style>
