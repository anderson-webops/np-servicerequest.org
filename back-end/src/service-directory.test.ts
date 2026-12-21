import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'node:process'
import { afterEach, beforeEach, test } from 'node:test'

import { createApp } from './app.js'
import { findKnownPlace, inferKnownPlaceFromText, knownPlaces } from './places.js'
import { searchServiceDirectory, ServiceDirectoryValidationError } from './service-directory.js'
import { readJsonFile, writeJsonFile } from './data.js'

const originalFetch = globalThis.fetch
const originalDataDirectory = env.SUBMISSIONS_DATA_DIR
const originalIdealistApiKey = env.IDEALIST_API_KEY

let dataDirectory = ''

beforeEach(async () => {
  dataDirectory = await mkdtemp(join(tmpdir(), 'np-servicerequest-service-directory-'))
  env.SUBMISSIONS_DATA_DIR = dataDirectory
  delete env.IDEALIST_API_KEY
  globalThis.fetch = originalFetch
})

afterEach(async () => {
  globalThis.fetch = originalFetch

  if (originalDataDirectory)
    env.SUBMISSIONS_DATA_DIR = originalDataDirectory
  else
    delete env.SUBMISSIONS_DATA_DIR

  if (originalIdealistApiKey)
    env.IDEALIST_API_KEY = originalIdealistApiKey
  else
    delete env.IDEALIST_API_KEY

  await rm(dataDirectory, { force: true, recursive: true })
})

test('service directory search reports when Idealist is not configured', async () => {
  const response = await searchServiceDirectory({
    provider: 'idealist',
    query: 'atlanta',
  })

  assert.equal(response.provider.configured, false)
  assert.equal(response.provider.syncState, 'unconfigured')
  assert.equal(response.results.length, 0)
  assert.match(response.provider.message, /not configured/i)
})

test('Idealist cache prunes the oldest listings and oversized files before search', async () => {
  const listingDirectory = join(dataDirectory, '_service-directory', 'idealist', 'listings')
  await mkdir(listingDirectory, { recursive: true })
  const updatedAt = new Date().toISOString()

  for (let offset = 0; offset < 1005; offset += 50) {
    await Promise.all(Array.from({ length: Math.min(50, 1005 - offset) }, (_, index) => {
      const id = `listing-${offset + index}`
      return writeFile(join(listingDirectory, `${id}.json`), JSON.stringify({ id, sourceUpdatedAt: updatedAt, locationType: 'REMOTE', title: id }))
    }))
  }

  await utimes(join(listingDirectory, 'listing-0.json'), new Date(0), new Date(0))
  await writeFile(join(listingDirectory, 'oversized.json'), 'x'.repeat(65 * 1024))

  const response = await searchServiceDirectory({ provider: 'idealist' })
  const files = await readdir(listingDirectory)
  assert.equal(response.provider.listingCount, 1000)
  assert.equal(files.length, 1000)
  assert.equal(files.includes('listing-0.json'), false)
  assert.equal(files.includes('oversized.json'), false)
})

test('Idealist cache stays within a cumulative byte budget', async () => {
  const listingDirectory = join(dataDirectory, '_service-directory', 'idealist', 'listings')
  await mkdir(listingDirectory, { recursive: true })
  const payload = JSON.stringify({
    locationType: 'REMOTE',
    searchText: 'x'.repeat(60 * 1024),
    sourceUpdatedAt: new Date().toISOString(),
    title: 'Synthetic listing',
  })

  for (let offset = 0; offset < 300; offset += 50) {
    await Promise.all(Array.from({ length: 50 }, (_, index) =>
      writeFile(join(listingDirectory, `listing-${offset + index}.json`), payload)))
  }

  await searchServiceDirectory({ provider: 'idealist' })
  const files = await readdir(listingDirectory)
  const sizes = await Promise.all(files.map(async file => (await stat(join(listingDirectory, file))).size))
  assert.ok(files.length < 300)
  assert.ok(sizes.reduce((total, size) => total + size, 0) <= 16 * 1024 * 1024)
})

test('service directory rejects excessive query length and token fan-out before loading listings', async () => {
  await assert.rejects(
    searchServiceDirectory({ query: 'a'.repeat(161) }),
    ServiceDirectoryValidationError,
  )
  await assert.rejects(
    searchServiceDirectory({ query: Array.from({ length: 13 }, (_, index) => `word${index}`).join(' ') }),
    ServiceDirectoryValidationError,
  )

  const response = await searchServiceDirectory({ query: Array.from({ length: 12 }, (_, index) => `word${index}`).join(' ') })
  assert.equal(response.query.query.split(' ').length, 12)
})

test('public service directory rejects excessive search work with a bounded response', async () => {
  const server = createApp().listen(0, '127.0.0.1')
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve)
      server.once('error', reject)
    })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const endpoint = `http://127.0.0.1:${address.port}/api/service-directory/search`
    const response = await originalFetch(`${endpoint}?query=${'a'.repeat(161)}`)
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { message: 'Search query is too long.' })
  }
  finally {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
    })
  }
})

test('location-bearing public search accepts a same-origin POST without URL coordinates', async () => {
  const server = createApp().listen(0, '127.0.0.1')
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve)
      server.once('error', reject)
    })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const endpoint = `http://127.0.0.1:${address.port}/api/service-directory/search`
    const response = await originalFetch(endpoint, {
      body: JSON.stringify({ lat: '33.749', lng: '-84.388', provider: 'idealist', query: 'food' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json() as { query: { lat: number, lng: number, query: string } }
    assert.equal(body.query.lat, 33.749)
    assert.equal(body.query.lng, -84.388)
    assert.equal(body.query.query, 'food')

    const numericResponse = await originalFetch(endpoint, {
      body: JSON.stringify({ lat: 34.0754, lng: -84.2941, pageSize: 6, radiusMiles: 10 }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    assert.equal(numericResponse.status, 200)
    const numeric = await numericResponse.json() as { query: { lat: number, lng: number, pageSize: number, radiusMiles: number } }
    assert.equal(numeric.query.lat, 34.0754)
    assert.equal(numeric.query.lng, -84.2941)
    assert.equal(numeric.query.pageSize, 6)
    assert.equal(numeric.query.radiusMiles, 10)

    const rejectedResponse = await originalFetch(endpoint, {
      body: JSON.stringify({ lat: '33.749', lng: '-84.388' }),
      headers: { 'content-type': 'application/json', origin: 'https://untrusted.example' },
      method: 'POST',
    })
    assert.equal(rejectedResponse.status, 403)
  }
  finally {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
    })
  }
})

test('location suggestions, post locations and city searches use the same Georgia places', async () => {
  assert.equal(new Set(knownPlaces.map(place => place.id)).size, knownPlaces.length)
  for (const place of knownPlaces)
    assert.equal(findKnownPlace(place.label)?.id, place.id)

  assert.equal(inferKnownPlaceFromText('near Johns Creek, GA')?.id, 'johns-creek-ga')
  assert.equal(inferKnownPlaceFromText('Sandy Springs, north of Atlanta')?.id, 'sandy-springs-ga')
  assert.equal(inferKnownPlaceFromText('Cobb County')?.id, 'marietta-ga')
  assert.equal(inferKnownPlaceFromText('Hamilton'), null)
  assert.equal(findKnownPlace('Sandy Springs food pantry'), null)
  const search = await searchServiceDirectory({ query: 'Sandy Springs, GA', radiusMiles: 15 })
  assert.equal(search.query.lat, 33.9315)
  assert.equal(search.query.lng, -84.3689)
})

test('service directory search syncs live Idealist listings into a local index', async () => {
  env.IDEALIST_API_KEY = 'test-idealist-key'

  const updatedAt = new Date().toISOString()
  let requestCount = 0

  globalThis.fetch = async (input) => {
    requestCount += 1
    const url = String(input)

    if (url.includes('/api/v1/listings/volops?')) {
      return new Response(JSON.stringify({
        hasMore: false,
        volops: [
          {
            id: 'idealist-opp-1',
            isPublished: true,
            name: 'Food pantry support',
            updated: updatedAt,
            url: {
              en: 'https://www.idealist.org/en/volunteer-opportunity/idealist-opp-1',
            },
          },
        ],
      }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      })
    }

    if (url.endsWith('/api/v1/listings/volops/idealist-opp-1')) {
      return new Response(JSON.stringify({
        volop: {
          address: {
            city: 'Atlanta',
            country: 'US',
            full: '123 Peachtree St NE, Atlanta, GA, United States',
            latitude: 33.749,
            longitude: -84.388,
            state: 'Georgia',
            stateCode: 'GA',
            zipcode: '30303',
          },
          applyUrl: 'https://example.org/apply',
          areasOfFocus: ['POVERTY', 'FOOD_SECURITY'],
          description: '<p>Help sort food and support pantry operations.</p>',
          functions: ['SUPPORT', 'LOGISTICS'],
          id: 'idealist-opp-1',
          image: {
            medium: 'https://example.org/image.jpg',
          },
          isRecurring: true,
          locationType: 'ONSITE',
          name: 'Food pantry support',
          org: {
            name: 'Atlanta Food Organization',
            url: {
              en: 'https://example.org/org',
            },
          },
          updated: updatedAt,
          url: {
            en: 'https://www.idealist.org/en/volunteer-opportunity/idealist-opp-1',
          },
        },
      }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      })
    }

    throw new Error(`Unexpected fetch URL: ${url}`)
  }

  const response = await searchServiceDirectory({
    lat: 33.749,
    lng: -84.388,
    provider: 'idealist',
    query: 'food pantry',
    radiusMiles: 25,
  })

  assert.equal(response.provider.configured, true)
  assert.equal(response.provider.listingCount, 1)
  assert.equal(response.results.length, 1)
  assert.equal(response.results[0]?.title, 'Food pantry support')
  assert.equal(response.results[0]?.organizationName, 'Atlanta Food Organization')
  assert.equal(response.results[0]?.locationType, 'ONSITE')
  assert.equal(response.results[0]?.isRecurring, true)
  assert.match(response.results[0]?.matchReason || '', /Idealist/i)
  assert.ok(requestCount >= 2)

  const nearby = await searchServiceDirectory({ query: 'Alpharetta', radiusMiles: 40 })
  assert.equal(nearby.results[0]?.title, 'Food pantry support')
  assert.ok((nearby.results[0]?.distanceMiles || 0) > 20)
  const outside = await searchServiceDirectory({ query: 'Alpharetta', radiusMiles: 10 })
  assert.equal(outside.pagination.totalItems, 0)
  const keyword = await searchServiceDirectory({ lat: 33.749, lng: -84.388, query: 'books' })
  assert.equal(keyword.results.length, 0)
})

test('empty provider results honor the minimum attempt interval for ordinary and forced searches', async () => {
  env.IDEALIST_API_KEY = 'synthetic-provider-key'
  let requestCount = 0
  globalThis.fetch = async () => {
    requestCount += 1
    return new Response(JSON.stringify({ hasMore: false, volops: [] }), { status: 200 })
  }

  const search = () => searchServiceDirectory({ provider: 'idealist', query: 'food' })
  const first = await search()
  assert.equal(first.provider.listingCount, 0)
  await search()
  await searchServiceDirectory({ provider: 'idealist', refresh: true })
  assert.equal(requestCount, 1)

  await writeJsonFile(join(dataDirectory, '_service-directory', 'idealist', 'state.json'), {
    cursorSince: null,
    lastAttemptedAt: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
    lastError: null,
    lastSyncedAt: new Date().toISOString(),
  })
  await Promise.all([search(), search()])
  assert.equal(requestCount, 2)
})

test('failed provider sync backs off and never returns private diagnostics', async () => {
  env.IDEALIST_API_KEY = 'synthetic-provider-key'
  let requestCount = 0
  let failureTime = 0
  const originalConsoleError = console.error
  console.error = () => {}
  globalThis.fetch = async () => {
    requestCount += 1
    await new Promise(resolve => setTimeout(resolve, 20))
    failureTime = Date.now()
    throw new Error('SYNTHETIC_PRIVATE_PROVIDER_DETAIL')
  }

  try {
    const search = () => searchServiceDirectory({ provider: 'idealist' })
    const first = await search()
    assert.equal(first.provider.lastError, 'Live service listings are temporarily unavailable.')
    const statePath = join(dataDirectory, '_service-directory', 'idealist', 'state.json')
    const storedState = await readJsonFile<{ lastAttemptedAt: string, lastError: string }>(statePath)
    assert.ok(Date.parse(storedState?.lastAttemptedAt || '') >= failureTime)
    assert.equal(storedState?.lastError, 'Live service listings are temporarily unavailable.')
    await search()
    await searchServiceDirectory({ provider: 'idealist', refresh: true })
    assert.equal(requestCount, 1)

    await writeJsonFile(join(dataDirectory, '_service-directory', 'idealist', 'state.json'), {
      cursorSince: null,
      lastAttemptedAt: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
      lastError: 'SYNTHETIC_LEGACY_PRIVATE_DETAIL',
      lastSyncedAt: null,
    })
    const backedOff = await search()
    assert.equal(backedOff.provider.lastError, 'Live service listings are temporarily unavailable.')
    assert.equal(requestCount, 1)

    await writeJsonFile(join(dataDirectory, '_service-directory', 'idealist', 'state.json'), {
      cursorSince: null,
      lastAttemptedAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
      lastError: 'SYNTHETIC_LEGACY_PRIVATE_DETAIL',
      lastSyncedAt: null,
    })
    await search()
    assert.equal(requestCount, 2)
  }
  finally {
    console.error = originalConsoleError
  }
})

test('future-dated provider attempts do not prevent an empty cache from recovering', async () => {
  env.IDEALIST_API_KEY = 'synthetic-provider-key'
  let requestCount = 0
  globalThis.fetch = async () => {
    requestCount += 1
    return new Response(JSON.stringify({ hasMore: false, volops: [] }), { status: 200 })
  }

  await writeJsonFile(join(dataDirectory, '_service-directory', 'idealist', 'state.json'), {
    cursorSince: null,
    lastAttemptedAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    lastError: null,
    lastSyncedAt: null,
  })
  await searchServiceDirectory({ provider: 'idealist' })
  assert.equal(requestCount, 1)
})

test('public search route redacts a legacy stored provider error', async () => {
  env.IDEALIST_API_KEY = 'synthetic-provider-key'
  await writeJsonFile(join(dataDirectory, '_service-directory', 'idealist', 'state.json'), {
    cursorSince: null,
    lastAttemptedAt: new Date().toISOString(),
    lastError: 'SYNTHETIC_LEGACY_PRIVATE_DETAIL',
    lastSyncedAt: null,
  })
  globalThis.fetch = async () => {
    throw new Error('Provider request should remain in cooldown')
  }

  const server = createApp().listen(0, '127.0.0.1')
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve)
      server.once('error', reject)
    })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const response = await originalFetch(`http://127.0.0.1:${address.port}/api/service-directory/search`)
    assert.equal(response.status, 200)
    const body = await response.json() as { provider: { lastError: string } }
    assert.equal(body.provider.lastError, 'Live service listings are temporarily unavailable.')
    assert.equal(JSON.stringify(body).includes('SYNTHETIC_LEGACY_PRIVATE_DETAIL'), false)
  }
  finally {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
    })
  }
})
