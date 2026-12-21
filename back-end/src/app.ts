import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { createHash, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import process from 'node:process'

import {
  AccountAuthenticationError,
  getViewerFromCookie,
  invalidateViewerSession,
  loginBoardAccount,
  registerBoardAccount,
} from './accounts.js'
import { boardActivityCategories } from './activity.js'
import {
  AdminAuthorizationError,
  AdminConfigurationError,
  adminReviewStatuses,
  AdminSubmissionNotFoundError,
  AdminSubmissionValidationError,
  assertValidAdminConfiguration,
  assertValidAdminSession,
  assertValidAdminKey,
  clearAdminSessionCookie,
  createAdminSessionCookie,
  createAdminSessionToken,
  invalidateAdminSession,
  listAdminSubmissions,
  reviewAdminSubmission,
} from './admin.js'
import {
  BoardAuthorizationError,
  boardItemSortOrders,
  BoardNotFoundError,
  BoardValidationError,
  claimBoardItemManagement,
  createBoardInteraction,
  createBoardInteractionReport,
  createBoardItemFromSubmission,
  createBoardItemReport,
  deleteBoardInteraction,
  deleteBoardItem,
  getPublicBoardItem,
  listBoardItems,
  revealBoardInteractionContact,
  revealBoardItemContact,
  setBoardItemResolution,
  validateBoardSubmissionFields,
} from './board.js'
import { normalizeStructuredContact } from './contact.js'
import { assertDataDirectoryReady } from './data.js'
import {
  canEmailBoardReplies,
  sendBoardInteractionNotificationEmail,
  sendBoardItemManagementLinkEmail,
  sendBoardItemNotificationEmail,
  sendBoardOwnerReplyNotificationEmail,
} from './notifications.js'
import {
  assertAllowedUnsafeRequest,
  assertValidRequestOriginConfiguration,
  BotProtectionError,
  clearSessionCookie,
  consumeRateLimit,
  createAntiBotChallenge,
  createSessionCookie,
  hashRateLimitIdentifier,
  isAllowedRequestOrigin,
  RateLimitError,
  RequestOriginError,
  validateAntiBotPayload,
} from './security.js'
import { searchServiceDirectory, ServiceDirectoryValidationError } from './service-directory.js'
import { resolveReleaseIdentity } from './release-identity.js'
import { assertSupportedRuntime } from './runtime-version.js'
import {
  AccountValidationError,
  isSubmissionKind,
  removeSavedSubmission,
  saveSubmission,
  SubmissionValidationError,
  withSubmissionMutationLock,
} from './submissions.js'

const startedAt = Date.now()
let pageview = 0

function getRateLimitClientId(request: express.Request) {
  return hashRateLimitIdentifier(
    request.ip || request.socket.remoteAddress || 'unknown',
  )
}

function getInlineScriptHashes(staticDirectory: string | undefined) {
  if (!staticDirectory)
    return []

  const htmlFiles = listHtmlFiles(staticDirectory)
  const hashes = new Set<string>()

  for (const htmlFile of htmlFiles) {
    const html = readFileSync(htmlFile, 'utf8')

    for (const { attributes, contents } of findScriptElements(html)) {
      if (
        /\bsrc\s*=/i.test(attributes)
        || /\btype\s*=\s*["']application\/json["']/i.test(attributes)
        || !contents
      ) {
        continue
      }

      hashes.add(`'sha256-${createHash('sha256').update(contents).digest('base64')}'`)
    }
  }

  if (!hashes.size)
    throw new Error('The generated site does not expose the expected inline script hashes.')

  return [...hashes]
}

function findTagEnd(html: string, start: number) {
  let quote = ''

  for (let index = start; index < html.length; index += 1) {
    const character = html[index]

    if (quote) {
      if (character === quote)
        quote = ''
      continue
    }

    if (character === '"' || character === '\'') {
      quote = character
      continue
    }

    if (character === '>')
      return index
  }

  return -1
}

function findScriptElements(html: string) {
  const lowerHtml = html.toLowerCase()
  const scripts: Array<{ attributes: string, contents: string }> = []
  let cursor = 0

  while (cursor < html.length) {
    const openingStart = lowerHtml.indexOf('<script', cursor)

    if (openingStart < 0)
      break

    const nameEnd = openingStart + '<script'.length
    if (!/[\s/>]/u.test(html[nameEnd] || '')) {
      cursor = nameEnd
      continue
    }

    const openingEnd = findTagEnd(html, nameEnd)
    if (openingEnd < 0)
      break

    let closingStart = lowerHtml.indexOf('</script', openingEnd + 1)
    while (closingStart >= 0 && !/[\s>]/u.test(html[closingStart + '</script'.length] || ''))
      closingStart = lowerHtml.indexOf('</script', closingStart + '</script'.length)

    if (closingStart < 0)
      break

    const closingEnd = findTagEnd(html, closingStart + '</script'.length)
    if (closingEnd < 0)
      break

    scripts.push({
      attributes: html.slice(nameEnd, openingEnd),
      contents: html.slice(openingEnd + 1, closingStart),
    })
    cursor = closingEnd + 1
  }

  return scripts
}

function listHtmlFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const entryPath = resolve(directory, entry.name)

      if (entry.isDirectory())
        return listHtmlFiles(entryPath)

      return entry.isFile() && entry.name.endsWith('.html') ? [entryPath] : []
    })
}

function getSingleQueryValue(value: unknown): string {
  if (Array.isArray(value))
    return getSingleQueryValue(value[0])

  if (typeof value === 'string')
    return value

  return ''
}

function parsePositiveInt(value: unknown, fallback: number, max: number) {
  const parsedValue = typeof value === 'number' && Number.isInteger(value)
    ? value
    : Number.parseInt(getSingleQueryValue(value), 10)

  if (!Number.isFinite(parsedValue) || parsedValue < 1)
    return fallback

  return Math.min(parsedValue, max)
}

function parseMaybeFloat(value: unknown) {
  const parsedValue = typeof value === 'number' ? value : Number.parseFloat(getSingleQueryValue(value))

  if (!Number.isFinite(parsedValue))
    return undefined

  return parsedValue
}

function handleApiError(response: express.Response, error: unknown) {
  if (error instanceof ServiceDirectoryValidationError) {
    response.status(400).json({ message: error.message })
    return true
  }

  if (error instanceof AdminSubmissionValidationError) {
    response.status(400).json({
      message: error.message,
    })
    return true
  }

  if (error instanceof AdminAuthorizationError) {
    response.status(401).json({
      message: error.message,
    })
    return true
  }

  if (error instanceof AccountAuthenticationError) {
    response.status(401).json({
      antiBot: createAntiBotChallenge(),
      message: error.message,
    })
    return true
  }

  if (error instanceof AdminConfigurationError) {
    response.status(503).json({
      message: error.message,
    })
    return true
  }

  if (error instanceof AdminSubmissionNotFoundError) {
    response.status(404).json({
      message: error.message,
    })
    return true
  }

  if (error instanceof SubmissionValidationError || error instanceof AccountValidationError || error instanceof BotProtectionError) {
    response.status(400).json({
      antiBot: createAntiBotChallenge(),
      message: error.message,
    })
    return true
  }

  if (error instanceof RateLimitError) {
    response.setHeader('Retry-After', Math.ceil(error.retryAfterMs / 1000))
    response.status(429).json({
      antiBot: createAntiBotChallenge(),
      message: error.message,
    })
    return true
  }

  if (error instanceof RequestOriginError) {
    response.status(403).json({
      message: error.message,
    })
    return true
  }

  if (error instanceof BoardAuthorizationError) {
    response.status(403).json({
      antiBot: createAntiBotChallenge(),
      message: error.message,
    })
    return true
  }

  if (error instanceof BoardNotFoundError) {
    response.status(404).json({
      antiBot: createAntiBotChallenge(),
      message: error.message,
    })
    return true
  }

  if (error instanceof BoardValidationError) {
    response.status(400).json({
      antiBot: createAntiBotChallenge(),
      message: error.message,
    })
    return true
  }

  return false
}

async function assertAdminRequest(request: express.Request) {
  try {
    await assertValidAdminSession(request.get('cookie'))
    return
  }
  catch (sessionError) {
    const adminKey = request.get('x-admin-key') || ''

    if (adminKey && !request.get('origin')) {
      consumeRateLimit(`admin:header:${getRateLimitClientId(request)}`, {
        limit: 120,
        windowMs: 1000 * 60 * 15,
      })
      assertValidAdminKey(adminKey)
      return
    }

    throw sessionError
  }
}

function hasHiddenPathSegment(pathname: string) {
  let decodedPath: string

  try {
    decodedPath = decodeURIComponent(pathname)
  }
  catch {
    return true
  }

  return decodedPath
    .split('/')
    .some(segment => segment.startsWith('.') && segment !== '.')
}

interface AppOptions {
  isStopping?: () => boolean
  readinessCheck?: () => Promise<void>
  staticDirectory?: string
}

export function createApp(options?: AppOptions) {
  assertSupportedRuntime()
  const app = express()
  const staticDirectory = options?.staticDirectory
    ? resolve(options.staticDirectory)
    : undefined
  const releaseIdentity = resolveReleaseIdentity(staticDirectory)
  const inlineScriptHashes = getInlineScriptHashes(staticDirectory)
  const staticFallbackHtml = staticDirectory
    ? readFileSync(resolve(staticDirectory, '200.html'), 'utf8')
    : undefined
  const readinessCheck = options?.readinessCheck ?? assertDataDirectoryReady
  const isStopping = options?.isStopping ?? (() => false)
  let activePublicBoardReads = 0

  async function runPublicBoardRead<T>(request: express.Request, read: () => Promise<T>) {
    consumeRateLimit(`board:read:${getRateLimitClientId(request)}`, {
      limit: 120,
      windowMs: 1000 * 60,
    })
    consumeRateLimit('board:read:all', {
      limit: 1200,
      windowMs: 1000 * 60,
    })

    if (activePublicBoardReads >= 8)
      throw new RateLimitError('The board is busy. Please try again shortly.', 1000)

    activePublicBoardReads += 1

    try {
      return await read()
    }
    finally {
      activePublicBoardReads -= 1
    }
  }

  if (process.env.NODE_ENV === 'production') {
    assertValidAdminConfiguration()
    assertValidRequestOriginConfiguration()
  }

  app.disable('x-powered-by')
  if (process.env.NODE_ENV === 'production' && process.env.TRUST_PROXY_HOPS) {
    const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS)

    if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5)
      throw new Error('TRUST_PROXY_HOPS must be an integer from 0 through 5.')

    if (trustProxyHops > 0)
      app.set('trust proxy', trustProxyHops)
  }

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'base-uri': ['\'self\''],
        'connect-src': [
          '\'self\'',
          'https://analytics.np-servicerequest.org',
          'https://analytics.jacobdanderson.net',
        ],
        'default-src': ['\'self\''],
        'font-src': ['\'self\'', 'data:'],
        'form-action': ['\'self\''],
        'frame-ancestors': ['\'none\''],
        'frame-src': ['\'none\''],
        'img-src': ['\'self\'', 'data:', 'blob:', 'https:'],
        'media-src': ['\'self\'', 'blob:'],
        'object-src': ['\'none\''],
        'script-src': [
          '\'self\'',
          ...inlineScriptHashes,
        ],
        'style-src': ['\'self\'', '\'unsafe-inline\''],
        'worker-src': ['\'self\'', 'blob:'],
      },
    },
    crossOriginEmbedderPolicy: false,
    frameguard: {
      action: 'deny',
    },
    referrerPolicy: {
      policy: 'strict-origin-when-cross-origin',
    },
  }))
  app.use((_request, response, next) => {
    response.setHeader(
      'Permissions-Policy',
      'accelerometer=(), autoplay=(), camera=(), geolocation=(self), gyroscope=(), microphone=(), payment=(), usb=()',
    )
    next()
  })

  const sendProbe = (request: express.Request, response: express.Response, ok: boolean) => {
    response.setHeader('Cache-Control', 'no-store')
    const probe = response.status(ok ? 200 : 503)
    return request.method === 'HEAD' ? probe.end() : probe.json({ ok })
  }
  const healthHandler: express.RequestHandler = (request, response) => {
    sendProbe(request, response, true)
  }
  const readinessHandler: express.RequestHandler = async (request, response) => {
    try {
      if (isStopping())
        throw new Error('Service is stopping.')
      await readinessCheck()
      sendProbe(request, response, true)
    }
    catch (error) {
      console.error('Readiness check failed:', error instanceof Error ? error.name : 'unknown error')
      sendProbe(request, response, false)
    }
  }

  app.head('/healthz', healthHandler)
  app.get('/healthz', healthHandler)
  app.head('/readyz', readinessHandler)
  app.get('/readyz', readinessHandler)

  app.use((_request, response, next) => {
    if (isStopping()) {
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('Retry-After', '5')
      response.status(503).json({ message: 'Service is stopping.' })
      return
    }

    next()
  })

  app.use(cors({
    allowedHeaders: ['content-type', 'x-admin-key'],
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS'],
    origin(origin, callback) {
      callback(null, !origin || isAllowedRequestOrigin(origin))
    },
  }))
  app.use((request, response, next) => {
    try {
      assertAllowedUnsafeRequest({
        method: request.method,
        origin: request.get('origin'),
        secFetchSite: request.get('sec-fetch-site'),
      })
      next()
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      next(error)
    }
  })
  app.use('/api', (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store')
    next()
  })
  app.use(express.json({ limit: '100kb' }))

  app.get('/api/health', (_request, response) => {
    response.json({
      ok: true,
      revision: releaseIdentity.revision,
      startedAt,
      version: releaseIdentity.version,
    })
  })

  app.get('/api/readyz', async (_request, response) => {
    try {
      await readinessCheck()
      response.json({
        dependencies: [{ name: 'submissions-data', status: 'ready' }],
        ok: true,
        revision: releaseIdentity.revision,
        status: 'ready',
        version: releaseIdentity.version,
      })
    }
    catch (error) {
      console.error('Readiness check failed:', error instanceof Error ? error.name : 'unknown error')
      response.status(503).json({
        dependencies: [{ name: 'submissions-data', status: 'unavailable' }],
        ok: false,
        status: 'unavailable',
      })
    }
  })

  app.get('/api/pageview', (request, response) => {
    try {
      consumeRateLimit(`pageview:${getRateLimitClientId(request)}`, {
        limit: 120,
        windowMs: 1000 * 60,
      })
      response.json({
        pageview: pageview++,
        startAt: startedAt,
      })
    }
    catch (error) {
      if (!handleApiError(response, error))
        response.status(500).json({ message: 'Unable to count that page view right now.' })
    }
  })

  const serviceDirectorySearchHandler: express.RequestHandler = async (request, response) => {
    try {
      const search = request.method === 'POST' ? request.body ?? {} : request.query
      consumeRateLimit(`service-directory:${getRateLimitClientId(request)}`, {
        limit: 30,
        windowMs: 1000 * 60 * 5,
      })

      response.json(await searchServiceDirectory({
        lat: parseMaybeFloat(search.lat),
        lng: parseMaybeFloat(search.lng),
        page: parsePositiveInt(search.page, 1, 999),
        pageSize: parsePositiveInt(search.pageSize, 12, 24),
        provider: 'idealist',
        query: getSingleQueryValue(search.query),
        radiusMiles: parsePositiveInt(search.radiusMiles, 40, 250),
        refresh: getSingleQueryValue(search.refresh) === 'true',
      }))
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to search service directory:', error)
      response.status(500).json({
        message: 'Unable to load live service listings right now.',
      })
    }
  }
  app.get('/api/service-directory/search', serviceDirectorySearchHandler)
  app.post('/api/service-directory/search', serviceDirectorySearchHandler)

  app.get('/api/admin/session', async (request, response) => {
    try {
      await assertValidAdminSession(request.get('cookie'))
      response.json({
        authenticated: true,
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      response.status(500).json({
        message: 'Unable to validate the admin session right now.',
      })
    }
  })

  app.post('/api/admin/session', async (request, response) => {
    try {
      const rawAdminKey = typeof request.body.adminKey === 'string' ? request.body.adminKey : ''
      consumeRateLimit(`admin:session:${getRateLimitClientId(request)}`, {
        limit: 8,
        windowMs: 1000 * 60 * 15,
      })
      consumeRateLimit(`admin:key:${hashRateLimitIdentifier(rawAdminKey)}`, {
        limit: 12,
        windowMs: 1000 * 60 * 60,
      })

      const sessionToken = await createAdminSessionToken(rawAdminKey)
      response.setHeader('Set-Cookie', createAdminSessionCookie(sessionToken))
      response.json({
        authenticated: true,
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      response.status(500).json({
        message: 'Unable to start an admin session right now.',
      })
    }
  })

  app.delete('/api/admin/session', async (request, response) => {
    try {
      await invalidateAdminSession(request.get('cookie'))
      response.setHeader('Set-Cookie', clearAdminSessionCookie())
      response.json({
        authenticated: false,
        ok: true,
      })
    }
    catch {
      response.status(500).json({
        message: 'Unable to end the admin session right now.',
      })
    }
  })

  app.get('/api/admin/submissions', async (request, response) => {
    try {
      await assertAdminRequest(request)

      const reviewFilter = getSingleQueryValue(request.query.review)
      const kindFilter = getSingleQueryValue(request.query.kind)
      const activityFilter = getSingleQueryValue(request.query.activityCategory)

      response.json({
        ok: true,
        ...await listAdminSubmissions({
          activityCategory: boardActivityCategories.includes(activityFilter as typeof boardActivityCategories[number])
            ? activityFilter as typeof boardActivityCategories[number]
            : 'all',
          activityPage: parsePositiveInt(request.query.activityPage, 1, 999),
          activityPageSize: parsePositiveInt(request.query.activityPageSize, 40, 100),
          kind: isSubmissionKind(kindFilter) ? kindFilter : 'all',
          review: adminReviewStatuses.includes(reviewFilter as typeof adminReviewStatuses[number])
            ? reviewFilter as typeof adminReviewStatuses[number]
            : 'all',
          submissionsPage: parsePositiveInt(request.query.submissionsPage, 1, 999),
          submissionsPageSize: parsePositiveInt(request.query.submissionsPageSize, 20, 100),
        }),
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to list admin submissions:', error)
      response.status(500).json({
        message: 'Unable to load admin submissions right now.',
      })
    }
  })

  app.post('/api/admin/submissions/:kind/:id/review', async (request, response) => {
    const { kind, id } = request.params

    if (!isSubmissionKind(kind)) {
      response.status(404).json({
        message: 'Unknown submission type.',
      })
      return
    }

    try {
      await assertAdminRequest(request)

      response.json({
        ok: true,
        submission: await reviewAdminSubmission({
          id,
          kind,
          notes: typeof request.body.notes === 'string' ? request.body.notes : '',
          status: typeof request.body.status === 'string' ? request.body.status : '',
        }),
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to review admin submission:', error)
      response.status(500).json({
        message: 'Unable to save that admin review right now.',
      })
    }
  })

  app.get('/api/board/bootstrap', async (request, response) => {
    const viewer = await getViewerFromCookie(request.get('cookie'))

    response.json({
      antiBot: createAntiBotChallenge(),
      replyEmailsAvailable: canEmailBoardReplies(),
      viewer,
    })
  })

  const boardItemsHandler: express.RequestHandler = async (request, response) => {
    try {
      const search = request.method === 'POST' ? request.body ?? {} : request.query
      const kindFilter = getSingleQueryValue(search.kind)
      const sort = getSingleQueryValue(search.sort)

      response.json(await runPublicBoardRead(request, () => listBoardItems({
        kind: isSubmissionKind(kindFilter) ? kindFilter : 'all',
        lat: parseMaybeFloat(search.lat),
        lng: parseMaybeFloat(search.lng),
        openOnly: search.openOnly === true || search.openOnly === 'true',
        page: parsePositiveInt(search.page, 1, 999),
        pageSize: parsePositiveInt(search.pageSize, 12, 50),
        query: getSingleQueryValue(search.query),
        sort: boardItemSortOrders.includes(sort as typeof boardItemSortOrders[number])
          ? sort as typeof boardItemSortOrders[number]
          : 'recent-activity',
      })))
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to list board items:', error)
      response.status(500).json({ message: 'Unable to load the live board right now.' })
    }
  }
  app.get('/api/board/items', boardItemsHandler)
  app.post('/api/board/items', boardItemsHandler)

  app.get('/api/board/items/:itemId', async (request, response) => {
    try {
      response.json({
        item: await runPublicBoardRead(request, () => getPublicBoardItem(
          request.params.itemId,
          getSingleQueryValue(request.query.after),
        )),
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to load board item:', error)
      response.status(500).json({
        message: 'Unable to load that board item right now.',
      })
    }
  })

  app.post('/api/submissions/:kind', async (request, response) => {
    const { kind } = request.params

    if (!isSubmissionKind(kind)) {
      response.status(404).json({
        message: 'Unknown submission type.',
      })
      return
    }

    try {
      consumeRateLimit(`submission:${kind}:${getRateLimitClientId(request)}`, {
        limit: 6,
        windowMs: 1000 * 60 * 15,
        overflowIdentity: `submission:${getRateLimitClientId(request)}`,
      })
      validateAntiBotPayload(request.body)

      const viewer = await getViewerFromCookie(request.get('cookie'))
      const boardItemId = randomUUID()
      const submissionId = randomUUID()
      const { result, createdBoardItem } = await withSubmissionMutationLock(submissionId, async () => {
        const result = await saveSubmission({
          boardItemId,
          kind,
          rawPayload: request.body,
          submissionId,
          validateFields(fields) {
            validateBoardSubmissionFields({ fields, kind })
          },
        })

        if (!result.accepted)
          return { result, createdBoardItem: null }

        try {
          const createdBoardItem = await createBoardItemFromSubmission({
            fields: result.fields,
            itemId: boardItemId,
            kind,
            submissionId: result.id,
            viewer,
          })
          return { result, createdBoardItem }
        }
        catch (error) {
          await removeSavedSubmission({
            createdAt: result.createdAt,
            id: result.id,
            kind,
          })
          throw error
        }
      })

      if (!createdBoardItem) {
        response.status(202).json({
          ok: true,
          id: result.id,
          accepted: false,
          createdAt: result.createdAt,
          antiBot: createAntiBotChallenge(),
        })
        return
      }

      void sendBoardItemNotificationEmail({
        authorName: createdBoardItem.item.author.displayName,
        contact: normalizeStructuredContact({
          legacyContact: result.fields.contact,
          method: result.fields.contact_method,
          note: result.fields.contact_note,
          value: result.fields.contact_value,
        }).display,
        context: createdBoardItem.item.attributes,
        createdAt: createdBoardItem.item.createdAt,
        itemId: createdBoardItem.item.id,
        kindLabel: createdBoardItem.item.kindLabel,
        summary: createdBoardItem.item.summary,
        title: createdBoardItem.item.title,
      }).catch((error) => {
        console.error('Failed to send board item notification:', error)
      })

      if (createdBoardItem.managementRecipientEmail && createdBoardItem.managementToken) {
        void sendBoardItemManagementLinkEmail({
          itemId: createdBoardItem.item.id,
          managementToken: createdBoardItem.managementToken,
          recipientEmail: createdBoardItem.managementRecipientEmail,
          title: createdBoardItem.item.title,
        }).catch((error) => {
          console.error('Failed to send board management email:', error)
        })
      }

      response.status(result.accepted ? 201 : 202).json({
        ok: true,
        id: result.id,
        accepted: result.accepted,
        antiBot: createAntiBotChallenge(),
        boardItem: createdBoardItem.item,
        deleteToken: createdBoardItem.deleteToken,
        createdAt: result.createdAt,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to store submission:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to store your submission right now.',
      })
    }
  })

  app.post('/api/board/items/:itemId/claim-management', async (request, response) => {
    try {
      consumeRateLimit(`claim:item:${getRateLimitClientId(request)}`, {
        limit: 20,
        windowMs: 1000 * 60 * 60,
      })

      const deleteToken = await claimBoardItemManagement({
        itemId: request.params.itemId,
        managementToken: typeof request.body.token === 'string' ? request.body.token : '',
      })

      response.json({
        antiBot: createAntiBotChallenge(),
        deleteToken,
        itemId: request.params.itemId,
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to claim board management link:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to claim that management link right now.',
      })
    }
  })

  app.post('/api/board/items/:itemId/interactions', async (request, response) => {
    try {
      consumeRateLimit(`interaction:${request.params.itemId}:${getRateLimitClientId(request)}`, {
        limit: 10,
        windowMs: 1000 * 60 * 15,
        overflowIdentity: `interaction:${getRateLimitClientId(request)}`,
      })
      validateAntiBotPayload(request.body)

      const viewer = await getViewerFromCookie(request.get('cookie'))
      const interactionResult = await createBoardInteraction({
        contact: typeof request.body.contact === 'string' ? request.body.contact : '',
        contactMethod: typeof request.body.contact_method === 'string' ? request.body.contact_method : '',
        contactNote: typeof request.body.contact_note === 'string' ? request.body.contact_note : '',
        contactValue: typeof request.body.contact_value === 'string' ? request.body.contact_value : '',
        itemId: request.params.itemId,
        message: typeof request.body.message === 'string' ? request.body.message : '',
        name: typeof request.body.name === 'string' ? request.body.name : '',
        viewer,
      })
      const interaction = interactionResult.interaction
      const normalizedReplyContact = normalizeStructuredContact({
        legacyContact: typeof request.body.contact === 'string' ? request.body.contact : viewer?.email || '',
        method: typeof request.body.contact_method === 'string' ? request.body.contact_method : viewer?.email ? 'email' : '',
        note: typeof request.body.contact_note === 'string' ? request.body.contact_note : '',
        value: typeof request.body.contact_value === 'string' ? request.body.contact_value : '',
      }).display

      void sendBoardInteractionNotificationEmail({
        authorName: interaction.author.displayName,
        contact: normalizedReplyContact,
        createdAt: interaction.createdAt,
        itemId: request.params.itemId,
        itemTitle: interactionResult.itemTitle,
        message: interaction.message,
      }).catch((error) => {
        console.error('Failed to send board interaction notification:', error)
      })

      if (interactionResult.itemNotificationPreference === 'email' && interactionResult.itemNotificationEmail) {
        void sendBoardOwnerReplyNotificationEmail({
          authorName: interaction.author.displayName,
          contact: normalizedReplyContact,
          createdAt: interaction.createdAt,
          itemId: request.params.itemId,
          itemTitle: interactionResult.itemTitle,
          message: interaction.message,
          recipientEmail: interactionResult.itemNotificationEmail,
        }).catch((error) => {
          console.error('Failed to send board owner reply notification:', error)
        })
      }

      response.status(201).json({
        antiBot: createAntiBotChallenge(),
        interaction,
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to store board interaction:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to post that response right now.',
      })
    }
  })

  app.post('/api/board/items/:itemId/contact', async (request, response) => {
    try {
      consumeRateLimit(`contact:item:${getRateLimitClientId(request)}`, {
        limit: 12,
        windowMs: 1000 * 60 * 60,
      })
      validateAntiBotPayload(request.body)

      response.json({
        antiBot: createAntiBotChallenge(),
        contact: await revealBoardItemContact(request.params.itemId),
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to reveal board item contact:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to reveal that contact right now.',
      })
    }
  })

  app.post('/api/board/items/:itemId/report', async (request, response) => {
    try {
      consumeRateLimit(`report:item:${getRateLimitClientId(request)}`, {
        limit: 8,
        windowMs: 1000 * 60 * 60,
      })
      validateAntiBotPayload(request.body)

      response.status(201).json({
        antiBot: createAntiBotChallenge(),
        ok: true,
        reportId: await createBoardItemReport({
          details: typeof request.body.details === 'string' ? request.body.details : '',
          itemId: request.params.itemId,
          reason: typeof request.body.reason === 'string' ? request.body.reason : '',
          viewer: await getViewerFromCookie(request.get('cookie')),
        }),
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to report board item:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to save that report right now.',
      })
    }
  })

  app.post('/api/board/items/:itemId/resolution', async (request, response) => {
    try {
      consumeRateLimit(`resolution:item:${request.params.itemId}:${getRateLimitClientId(request)}`, {
        limit: 12,
        windowMs: 1000 * 60 * 60,
        overflowIdentity: `resolution:item:${getRateLimitClientId(request)}`,
      })
      validateAntiBotPayload(request.body)

      response.json({
        antiBot: createAntiBotChallenge(),
        item: await setBoardItemResolution({
          deleteToken: typeof request.body.deleteToken === 'string' ? request.body.deleteToken : '',
          itemId: request.params.itemId,
          resolutionStatus: typeof request.body.status === 'string' ? request.body.status : '',
          viewer: await getViewerFromCookie(request.get('cookie')),
        }),
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to update board item resolution:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to update that board item right now.',
      })
    }
  })

  app.delete('/api/board/items/:itemId', async (request, response) => {
    try {
      consumeRateLimit(`delete:item:${getRateLimitClientId(request)}`, {
        limit: 8,
        windowMs: 1000 * 60 * 60,
      })
      validateAntiBotPayload(request.body)

      await deleteBoardItem({
        deleteToken: typeof request.body.deleteToken === 'string' ? request.body.deleteToken : '',
        itemId: request.params.itemId,
        viewer: await getViewerFromCookie(request.get('cookie')),
      })

      response.json({
        antiBot: createAntiBotChallenge(),
        itemId: request.params.itemId,
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to delete board item:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to delete that board item right now.',
      })
    }
  })

  app.post('/api/board/items/:itemId/interactions/:interactionId/contact', async (request, response) => {
    try {
      consumeRateLimit(`contact:interaction:${getRateLimitClientId(request)}`, {
        limit: 12,
        windowMs: 1000 * 60 * 60,
      })
      validateAntiBotPayload(request.body)

      response.json({
        antiBot: createAntiBotChallenge(),
        contact: await revealBoardInteractionContact(request.params.itemId, request.params.interactionId),
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to reveal board interaction contact:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to reveal that contact right now.',
      })
    }
  })

  app.post('/api/board/items/:itemId/interactions/:interactionId/report', async (request, response) => {
    try {
      consumeRateLimit(`report:interaction:${getRateLimitClientId(request)}`, {
        limit: 8,
        windowMs: 1000 * 60 * 60,
      })
      validateAntiBotPayload(request.body)

      response.status(201).json({
        antiBot: createAntiBotChallenge(),
        ok: true,
        reportId: await createBoardInteractionReport({
          details: typeof request.body.details === 'string' ? request.body.details : '',
          interactionId: request.params.interactionId,
          itemId: request.params.itemId,
          reason: typeof request.body.reason === 'string' ? request.body.reason : '',
          viewer: await getViewerFromCookie(request.get('cookie')),
        }),
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to report board interaction:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to save that report right now.',
      })
    }
  })

  app.delete('/api/board/items/:itemId/interactions/:interactionId', async (request, response) => {
    try {
      consumeRateLimit(`delete:interaction:${getRateLimitClientId(request)}`, {
        limit: 12,
        windowMs: 1000 * 60 * 60,
      })
      validateAntiBotPayload(request.body)

      await deleteBoardInteraction({
        interactionId: request.params.interactionId,
        itemId: request.params.itemId,
        viewer: await getViewerFromCookie(request.get('cookie')),
      })

      response.json({
        antiBot: createAntiBotChallenge(),
        interactionId: request.params.interactionId,
        itemId: request.params.itemId,
        ok: true,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to delete board interaction:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to delete that board response right now.',
      })
    }
  })

  app.post('/api/board/account/register', async (request, response) => {
    try {
      consumeRateLimit(`account:register:${getRateLimitClientId(request)}`, {
        limit: 5,
        windowMs: 1000 * 60 * 15,
      })
      validateAntiBotPayload(request.body)

      const account = await registerBoardAccount({
        displayName: typeof request.body.displayName === 'string' ? request.body.displayName : '',
        email: typeof request.body.email === 'string' ? request.body.email : '',
        password: typeof request.body.password === 'string' ? request.body.password : '',
      })

      await invalidateViewerSession(request.get('cookie'))
      response.setHeader('Set-Cookie', createSessionCookie(account.sessionToken))
      response.status(201).json({
        antiBot: createAntiBotChallenge(),
        ok: true,
        viewer: account.viewer,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to register board account:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to create an account right now.',
      })
    }
  })

  app.post('/api/board/account/login', async (request, response) => {
    try {
      const loginEmail = typeof request.body.email === 'string' ? request.body.email : ''
      consumeRateLimit(`account:login:${getRateLimitClientId(request)}`, {
        limit: 8,
        windowMs: 1000 * 60 * 15,
      })
      consumeRateLimit(`account:login-email:${hashRateLimitIdentifier(loginEmail)}`, {
        limit: 12,
        windowMs: 1000 * 60 * 60,
      })
      validateAntiBotPayload(request.body)

      const account = await loginBoardAccount({
        email: loginEmail,
        password: typeof request.body.password === 'string' ? request.body.password : '',
      })

      await invalidateViewerSession(request.get('cookie'))
      response.setHeader('Set-Cookie', createSessionCookie(account.sessionToken))
      response.json({
        antiBot: createAntiBotChallenge(),
        ok: true,
        viewer: account.viewer,
      })
    }
    catch (error) {
      if (handleApiError(response, error))
        return

      console.error('Failed to log into board account:', error)
      response.status(500).json({
        antiBot: createAntiBotChallenge(),
        message: 'Unable to sign in right now.',
      })
    }
  })

  app.post('/api/board/account/logout', async (request, response) => {
    await invalidateViewerSession(request.get('cookie'))
    response.setHeader('Set-Cookie', clearSessionCookie())
    response.json({
      antiBot: createAntiBotChallenge(),
      ok: true,
    })
  })

  app.use('/api', (_request, response) => {
    response.status(404).json({
      message: 'That API route does not exist.',
    })
  })

  if (staticDirectory && staticFallbackHtml !== undefined) {
    app.use((request, response, next) => {
      if (hasHiddenPathSegment(request.path)) {
        response.status(404).type('text/plain').send('Not found.')
        return
      }

      next()
    })
    app.use(express.static(staticDirectory, {
      index: 'index.html',
      setHeaders(response, filePath) {
        const extension = extname(filePath)

        if (extension === '.html' || filePath.endsWith('release.json')) {
          response.setHeader('Cache-Control', 'no-store')
          return
        }

        if (filePath.includes('/_nuxt/'))
          response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        else
          response.setHeader('Cache-Control', 'public, max-age=3600')
      },
    }))
    app.use((request, response, next) => {
      if (!['GET', 'HEAD'].includes(request.method)) {
        next()
        return
      }

      response.setHeader('Cache-Control', 'no-store')
      response.type('html')

      if (request.method === 'HEAD') {
        response.end()
        return
      }

      response.send(staticFallbackHtml)
    })
  }

  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    if (error instanceof SyntaxError) {
      response.status(400).json({
        message: 'The request body is not valid JSON.',
      })
      return
    }

    console.error('Unhandled API request error:', error)
    response.status(500).json({
      message: 'The server could not complete that request.',
    })
  })

  return app
}
