import type { GeoPoint } from '../../../back-end/src/places'
import { findKnownPlace, getDistanceMiles } from '../../../back-end/src/places'
import { getApiEndpoint } from './api'

export { findKnownPlace, knownPlaces } from '../../../back-end/src/places'

export interface ServiceDirectoryEntry {
  coordinates?: GeoPoint
  coverageLabel: string
  id: string
  name: string
  opportunityUrl: string
  summary: string
  tags: string[]
}

export interface ServiceDirectoryMatch extends ServiceDirectoryEntry {
  distanceMiles: number | null
}

export interface ServiceDirectoryProviderStatus {
  configured: boolean
  id: 'idealist'
  lastAttemptedAt: string | null
  lastError: string | null
  lastSyncedAt: string | null
  listingCount: number
  message: string
  sourceUrl: string
  syncState: 'idle' | 'syncing' | 'unconfigured'
}

export interface ServiceDirectoryProviderResult {
  applyUrl: string
  areasOfFocus: string[]
  distanceMiles: number | null
  functionTags: string[]
  id: string
  imageUrl: string | null
  isRecurring: boolean
  locationLabel: string
  locationType: 'HYBRID' | 'ONSITE' | 'REMOTE' | 'UNKNOWN'
  matchReason: string
  opportunityUrl: string
  organizationName: string
  organizationUrl: string | null
  provider: 'idealist'
  sourceUpdatedAt: string
  summary: string
  title: string
}

export interface ServiceDirectorySearchResponse {
  ok: true
  pagination: {
    hasNextPage: boolean
    hasPreviousPage: boolean
    page: number
    pageSize: number
    totalItems: number
    totalPages: number
  }
  provider: ServiceDirectoryProviderStatus
  query: {
    lat: number | null
    lng: number | null
    page: number
    pageSize: number
    provider: 'idealist'
    query: string
    radiusMiles: number
    refresh: boolean
  }
  results: ServiceDirectoryProviderResult[]
}

export function getServiceDirectoryEndpoint(apiBaseUrl: string, path = 'search') {
  const normalizedPath = path.replace(/^\/+/, '').replace(/^service-directory\/+/, '').replace(/^api\/service-directory\/+/, '')

  return getApiEndpoint(apiBaseUrl, `service-directory/${normalizedPath}`)
}

export const nationwideServiceSites: ServiceDirectoryEntry[] = [
  {
    coverageLabel: 'Nationwide and international',
    id: 'idealist',
    name: 'Idealist',
    opportunityUrl: 'https://www.idealist.org/en/volunteer',
    summary: 'In-person and virtual roles by cause, skill or location.',
    tags: [],
  },
  {
    coverageLabel: 'Nationwide and international',
    id: 'justserve',
    name: 'JustServe',
    opportunityUrl: 'https://www.justserve.org/',
    summary: 'Local and virtual service projects for individuals and groups.',
    tags: [],
  },
  {
    coverageLabel: 'Nationwide',
    id: 'americorps',
    name: 'AmeriCorps',
    opportunityUrl: 'https://my.americorps.gov/mp/listing/publicRequestSearch.do',
    summary: 'Service programs by location and program type.',
    tags: [],
  },
  {
    coverageLabel: 'Nationwide and international',
    id: 'points-of-light',
    name: 'Points of Light Engage',
    opportunityUrl: 'https://engage.pointsoflight.org/',
    summary: 'Volunteer opportunities by interest and location.',
    tags: [],
  },
]

export const areaSpecificServiceSites: ServiceDirectoryEntry[] = [
  {
    coordinates: { lat: 33.749, lng: -84.388 },
    coverageLabel: 'Metro Atlanta',
    id: 'hands-on-atlanta',
    name: 'Hands On Atlanta',
    opportunityUrl: 'https://volunteer.handsonatlanta.org/',
    summary: 'School and nonprofit projects across metro Atlanta.',
    tags: ['atlanta', 'metro atlanta', 'georgia', 'regional volunteer hub', 'calendar', 'projects'],
  },
  {
    coordinates: { lat: 33.9562, lng: -83.9879 },
    coverageLabel: 'Lawrenceville, Gwinnett County',
    id: 'streetwise-georgia',
    name: 'StreetWise Georgia',
    opportunityUrl: 'https://www.streetwisegeorgia.org/volunteer',
    summary: 'Food pantry shifts and community events in Lawrenceville.',
    tags: ['gwinnett', 'metro atlanta', 'georgia', 'food pantry', 'local nonprofit', 'volunteer application'],
  },
]

function normalizeSearchValue(value: string) {
  return value.toLowerCase().replaceAll(/[^a-z0-9]+/g, ' ').trim()
}

export function searchAreaSpecificSites(options: {
  origin: GeoPoint | null
  query: string
  radiusMiles: number
}) {
  const keywords = findKnownPlace(options.query) ? [] : normalizeSearchValue(options.query).split(' ').filter(Boolean)
  return areaSpecificServiceSites
    .map<ServiceDirectoryMatch>(site => ({
      ...site,
      distanceMiles: options.origin && site.coordinates ? getDistanceMiles(options.origin, site.coordinates) : null,
    }))
    .filter((site) => {
      if (site.distanceMiles != null && site.distanceMiles > options.radiusMiles)
        return false

      const text = normalizeSearchValue([site.name, site.coverageLabel, site.summary, ...site.tags].join(' '))
      return keywords.every(keyword => text.includes(keyword))
    })
    .sort((left, right) =>
      (left.distanceMiles ?? Infinity) - (right.distanceMiles ?? Infinity) || left.name.localeCompare(right.name),
    )
}
