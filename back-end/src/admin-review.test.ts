import type { Server } from 'node:http'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { env } from 'node:process'
import { after, before, test } from 'node:test'

const adminKey = 'test-admin-key'
let baseUrl = ''
let dataDirectory = ''
let server: Server | null = null

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function fetchJson(path: string, init?: RequestInit) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers || {}),
    },
  })

  return {
    body: await response.json() as Record<string, unknown>,
    response,
  }
}

async function getAgedAntiBotChallenge() {
  const { body, response } = await fetchJson('/api/board/bootstrap', {
    method: 'GET',
  })

  assert.equal(response.status, 200)
  assert.ok(body.antiBot)

  await sleep(1250)
  return body.antiBot as { issuedAt: number, token: string }
}

async function listFiles(directory: string) {
  try {
    return await readdir(directory)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return []
    throw error
  }
}

before(async () => {
  dataDirectory = await mkdtemp(join(tmpdir(), 'np-sr-admin-review-'))
  env.SUBMISSIONS_DATA_DIR = dataDirectory
  env.BOARD_ADMIN_KEY = adminKey
  env.ENABLE_BOARD_EMAIL_NOTIFICATIONS = 'false'
  env.ENABLE_BOARD_MANAGEMENT_EMAILS = 'false'
  env.ENABLE_BOARD_REPLY_NOTIFICATION_EMAILS = 'false'

  const { createApp } = await import('./app.js')
  server = createServer(createApp())

  await new Promise<void>((resolve, reject) => {
    server?.listen(0, '127.0.0.1', (error?: Error) => {
      if (error) {
        reject(error)
        return
      }

      resolve()
    })
  })

  const address = server.address()

  if (!address || typeof address === 'string')
    throw new Error('Failed to start test server.')

  baseUrl = `http://127.0.0.1:${address.port}`
})

after(async () => {
  delete env.SUBMISSIONS_DATA_DIR
  delete env.BOARD_ADMIN_KEY
  delete env.ENABLE_BOARD_EMAIL_NOTIFICATIONS
  delete env.ENABLE_BOARD_MANAGEMENT_EMAILS
  delete env.ENABLE_BOARD_REPLY_NOTIFICATION_EMAILS

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error?: Error) => {
        if (error) {
          reject(error)
          return
        }

        resolve()
      })
    })
  }

  if (dataDirectory)
    await rm(dataDirectory, { force: true, recursive: true })
})

test('invalid board fields do not persist a submission or board item', async () => {
  const submissionDirectory = resolve(dataDirectory, 'service-request')

  try {
    for (const invalidFields of [
      { name: 'N'.repeat(81), projectType: 'Community project', error: /name.*too long/i },
      { name: 'Normal Name', projectType: 'T'.repeat(2001), error: /title.*too long/i },
    ]) {
      const antiBot = await getAgedAntiBotChallenge()
      const { body, response } = await fetchJson('/api/submissions/service-request', {
        body: JSON.stringify({
          challengeIssuedAt: String(antiBot.issuedAt),
          challengeToken: antiBot.token,
          contact: 'poster@example.com',
          details: 'Help with a neighborhood project.',
          location: 'Downtown',
          name: invalidFields.name,
          project_type: invalidFields.projectType,
          timing: 'This weekend',
        }),
        method: 'POST',
      })

      assert.equal(response.status, 400)
      assert.match(String(body.message), invalidFields.error)
      assert.deepEqual(await listFiles(submissionDirectory), [])
      assert.deepEqual(await listFiles(resolve(dataDirectory, '_board', 'items')), [])
    }

    const antiBot = await getAgedAntiBotChallenge()
    const { body, response } = await fetchJson('/api/submissions/service-request', {
      body: JSON.stringify({
        'bot-field': 'automated sender',
        challengeIssuedAt: String(antiBot.issuedAt),
        challengeToken: antiBot.token,
      }),
      method: 'POST',
    })
    assert.equal(response.status, 400)
    assert.match(String(body.message), /automated submissions/i)
    assert.deepEqual(await listFiles(submissionDirectory), [])
  }
  finally {
    await rm(submissionDirectory, { force: true, recursive: true })
  }
})

test('a board write failure does not leave an orphaned submission', async () => {
  const boardDirectory = resolve(dataDirectory, '_board')
  const boardItemPath = resolve(boardDirectory, 'items')
  const submissionDirectory = resolve(dataDirectory, 'service-request')
  await mkdir(boardDirectory, { recursive: true })
  await writeFile(boardItemPath, 'block board item writes')

  try {
    const antiBot = await getAgedAntiBotChallenge()
    const { response } = await fetchJson('/api/submissions/service-request', {
      body: JSON.stringify({
        challengeIssuedAt: String(antiBot.issuedAt),
        challengeToken: antiBot.token,
        contact: 'poster@example.com',
        details: 'Help with a neighborhood project.',
        location: 'Downtown',
        name: 'Board Write Test',
        project_type: 'Community project',
        timing: 'This weekend',
      }),
      method: 'POST',
    })

    assert.equal(response.status, 500)
    assert.deepEqual(await listFiles(submissionDirectory), [])
  }
  finally {
    await rm(boardItemPath, { force: true })
    await rm(submissionDirectory, { force: true, recursive: true })
  }
})

test('an activity write failure removes the incomplete board item and submission', async () => {
  const boardDirectory = resolve(dataDirectory, '_board')
  const activityPath = resolve(boardDirectory, 'activity')
  const submissionDirectory = resolve(dataDirectory, 'service-request')
  await mkdir(boardDirectory, { recursive: true })
  await writeFile(activityPath, 'block activity writes')

  try {
    const antiBot = await getAgedAntiBotChallenge()
    const { response } = await fetchJson('/api/submissions/service-request', {
      body: JSON.stringify({
        challengeIssuedAt: String(antiBot.issuedAt),
        challengeToken: antiBot.token,
        contact: 'poster@example.com',
        details: 'Help with a neighborhood project.',
        location: 'Downtown',
        name: 'Activity Write Test',
        project_type: 'Community project',
        timing: 'This weekend',
      }),
      method: 'POST',
    })

    assert.equal(response.status, 500)
    assert.deepEqual(await listFiles(submissionDirectory), [])
    assert.deepEqual(await listFiles(resolve(boardDirectory, 'items')), [])
  }
  finally {
    await rm(activityPath, { force: true })
    await rm(submissionDirectory, { force: true, recursive: true })
    const { resetRateLimitStateForTests } = await import('./security.js')
    resetRateLimitStateForTests()
  }
})

test('rejected submissions disappear from the public board while remaining in admin review and activity logs', async () => {
  const antiBot = await getAgedAntiBotChallenge()

  const { body: createdSubmission, response: createResponse } = await fetchJson('/api/submissions/item-request', {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact: 'poster@example.com',
      details: 'Need a ladder for a gutter repair this weekend.',
      duration: 'Two days',
      item_needed: 'Extension ladder',
      name: 'Morgan Poster',
      neighborhood: 'Downtown',
      pickup_plan: 'Can pick up after work',
    }),
    method: 'POST',
  })

  assert.equal(createResponse.status, 201)
  assert.equal(createdSubmission.accepted, true)
  assert.ok(createdSubmission.boardItem)

  const createdBoardItem = createdSubmission.boardItem as { id: string }
  const createdSubmissionId = String(createdSubmission.id)
  const submissionDirectory = resolve(dataDirectory, 'item-request')
  const submissionFile = (await listFiles(submissionDirectory)).find(name => name.includes(createdSubmissionId))
  assert.ok(submissionFile)
  const storedSubmission = JSON.parse(await readFile(resolve(submissionDirectory, submissionFile), 'utf8'))
  assert.equal(storedSubmission.board?.itemId, createdBoardItem.id)

  const { body: initialBoard, response: initialBoardResponse } = await fetchJson('/api/board/items', {
    method: 'GET',
  })

  assert.equal(initialBoardResponse.status, 200)
  assert.equal((initialBoard.items as Array<{ id: string }>).length, 1)
  assert.equal((initialBoard.items as Array<{ id: string }>)[0]?.id, createdBoardItem.id)

  const { withSubmissionMutationLock } = await import('./submissions.js')
  let releaseLock = () => {}
  let signalLockEntered = () => {}
  const lockEntered = new Promise<void>((resolveLock) => { signalLockEntered = resolveLock })
  const lockRelease = new Promise<void>((resolveLock) => { releaseLock = resolveLock })
  const heldLock = withSubmissionMutationLock(createdSubmissionId, async () => {
    signalLockEntered()
    await lockRelease
  })
  await lockEntered

  const reviewRequest = fetchJson(`/api/admin/submissions/item-request/${createdSubmissionId}/review`, {
    body: JSON.stringify({
      notes: 'Rejected during admin review.',
      status: 'rejected',
    }),
    headers: {
      'x-admin-key': adminKey,
    },
    method: 'POST',
  })
  let reviewSettled = false
  void reviewRequest.then(() => { reviewSettled = true }, () => { reviewSettled = true })

  try {
    await sleep(100)
    assert.equal(reviewSettled, false)
  }
  finally {
    releaseLock()
  }

  await heldLock
  const { body: rejectedReview, response: rejectResponse } = await reviewRequest

  assert.equal(rejectResponse.status, 200)
  const rejectedSubmission = rejectedReview.submission as {
    board?: { publicState?: string }
    review?: { status?: string }
  } | undefined

  assert.equal(rejectedSubmission?.review?.status, 'rejected')
  assert.equal(rejectedSubmission?.board?.publicState, 'hidden_by_admin')

  const { body: hiddenBoard, response: hiddenBoardResponse } = await fetchJson('/api/board/items', {
    method: 'GET',
  })

  assert.equal(hiddenBoardResponse.status, 200)
  assert.equal((hiddenBoard.items as Array<unknown>).length, 0)

  const { body: hiddenContactBody, response: hiddenContactResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/contact`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
    }),
    method: 'POST',
  })

  assert.equal(hiddenContactResponse.status, 404)
  assert.equal(hiddenContactBody.message, 'That board item is no longer available on the public board.')

  const { body: hiddenReplyBody, response: hiddenReplyResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/interactions`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact: 'reply@example.com',
      message: 'I can help with that ladder.',
      name: 'Helpful Neighbor',
    }),
    method: 'POST',
  })

  assert.equal(hiddenReplyResponse.status, 404)
  assert.equal(hiddenReplyBody.message, 'That board item is no longer available on the public board.')

  const { body: adminListing, response: adminListingResponse } = await fetchJson('/api/admin/submissions', {
    headers: {
      'x-admin-key': adminKey,
    },
    method: 'GET',
  })

  assert.equal(adminListingResponse.status, 200)
  assert.ok((adminListing.submissions as Array<{ id: string, review: { status: string }, board: { publicState: string } }>).some(submission =>
    submission.id === createdSubmissionId
    && submission.review.status === 'rejected'
    && submission.board.publicState === 'hidden_by_admin',
  ))
  assert.ok((adminListing.activity as Array<{ action: string, itemId?: string }>).some(entry =>
    entry.action === 'board_item_hidden_by_admin'
    && entry.itemId === createdBoardItem.id,
  ))

  const { body: restoredReview, response: restoreResponse } = await fetchJson(`/api/admin/submissions/item-request/${createdSubmissionId}/review`, {
    body: JSON.stringify({
      notes: '',
      status: 'pending',
    }),
    headers: {
      'x-admin-key': adminKey,
    },
    method: 'POST',
  })

  assert.equal(restoreResponse.status, 200)
  const restoredSubmission = restoredReview.submission as {
    board?: { publicState?: string }
    review?: { status?: string }
  } | undefined

  assert.equal(restoredSubmission?.review?.status, 'pending')
  assert.equal(restoredSubmission?.board?.publicState, 'visible')

  const { body: restoredBoard, response: restoredBoardResponse } = await fetchJson('/api/board/items', {
    method: 'GET',
  })

  assert.equal(restoredBoardResponse.status, 200)
  assert.equal((restoredBoard.items as Array<{ id: string }>).length, 1)
  assert.equal((restoredBoard.items as Array<{ id: string }>)[0]?.id, createdBoardItem.id)
})

test('board and admin listings support server-side pagination and filters', async () => {
  const antiBot = await getAgedAntiBotChallenge()
  const createdBoardItemIds: string[] = []

  for (const [index, projectType] of ['Cleanup Alpha', 'Cleanup Beta', 'Cleanup Gamma'].entries()) {
    const { body: createdSubmission, response: createResponse } = await fetchJson('/api/submissions/service-request', {
      body: JSON.stringify({
        challengeIssuedAt: String(antiBot.issuedAt),
        challengeToken: antiBot.token,
        contact: `service-${index}@example.com`,
        details: `Need help with ${projectType.toLowerCase()}.`,
        location: 'West side',
        name: `Service Poster ${index + 1}`,
        project_type: projectType,
        timing: 'This weekend',
      }),
      method: 'POST',
    })

    assert.equal(createResponse.status, 201)
    assert.equal(createdSubmission.accepted, true)
    assert.ok(createdSubmission.boardItem)
    createdBoardItemIds.push((createdSubmission.boardItem as { id: string }).id)
  }

  const { body: firstBoardPage, response: firstBoardPageResponse } = await fetchJson('/api/board/items?kind=service-request&page=1&pageSize=2', {
    method: 'GET',
  })

  assert.equal(firstBoardPageResponse.status, 200)
  assert.equal((firstBoardPage.pagination as { page: number }).page, 1)
  assert.equal((firstBoardPage.pagination as { pageSize: number }).pageSize, 2)
  assert.equal((firstBoardPage.pagination as { totalItems: number }).totalItems, 3)
  assert.equal((firstBoardPage.items as Array<{ id: string }>).length, 2)
  assert.equal((firstBoardPage.items as Array<{ id: string }>)[0]?.id, createdBoardItemIds[2])
  assert.equal((firstBoardPage.items as Array<{ id: string }>)[1]?.id, createdBoardItemIds[1])
  assert.equal((firstBoardPage.counts as Record<string, number>)['service-request'], 3)
  assert.deepEqual(firstBoardPage.activitySummary, {
    answered: 0,
    closed: 0,
    fulfilled: 0,
    needsFirstReply: 3,
    open: 3,
    total: 3,
  })

  const { body: secondBoardPage, response: secondBoardPageResponse } = await fetchJson('/api/board/items?kind=service-request&page=2&pageSize=2', {
    method: 'GET',
  })

  assert.equal(secondBoardPageResponse.status, 200)
  assert.equal((secondBoardPage.pagination as { page: number }).page, 2)
  assert.equal((secondBoardPage.items as Array<{ id: string }>).length, 1)
  assert.equal((secondBoardPage.items as Array<{ id: string }>)[0]?.id, createdBoardItemIds[0])

  const { body: searchedBoard, response: searchedBoardResponse } = await fetchJson('/api/board/items?kind=service-request&query=gamma&sort=oldest', {
    method: 'GET',
  })

  assert.equal(searchedBoardResponse.status, 200)
  assert.equal((searchedBoard.pagination as { totalItems: number }).totalItems, 1)
  assert.equal((searchedBoard.items as Array<{ id: string }>).length, 1)
  assert.equal((searchedBoard.items as Array<{ id: string }>)[0]?.id, createdBoardItemIds[2])
  assert.equal((searchedBoard.counts as Record<string, number>)['service-request'], 1)

  const { body: oldestBoard, response: oldestBoardResponse } = await fetchJson('/api/board/items?kind=service-request&sort=oldest&page=1&pageSize=2', {
    method: 'GET',
  })

  assert.equal(oldestBoardResponse.status, 200)
  assert.equal((oldestBoard.items as Array<{ id: string }>)[0]?.id, createdBoardItemIds[0])
  assert.equal((oldestBoard.items as Array<{ id: string }>)[1]?.id, createdBoardItemIds[1])

  const { body: adminListing, response: adminListingResponse } = await fetchJson('/api/admin/submissions?review=pending&kind=service-request&submissionsPage=1&submissionsPageSize=2&activityCategory=posts&activityPage=1&activityPageSize=2', {
    headers: {
      'x-admin-key': adminKey,
    },
    method: 'GET',
  })

  assert.equal(adminListingResponse.status, 200)
  assert.equal((adminListing.submissionsPagination as { totalItems: number }).totalItems, 3)
  assert.equal((adminListing.submissions as Array<{ id: string, kind: string, review: { status: string } }>).length, 2)
  assert.ok((adminListing.submissions as Array<{ kind: string, review: { status: string } }>).every(submission =>
    submission.kind === 'service-request' && submission.review.status === 'pending',
  ))
  assert.equal((adminListing.kindCounts as Record<string, number>)['service-request'], 3)
  assert.ok((adminListing.activity as Array<{ category: string }>).length <= 2)
  assert.ok((adminListing.activity as Array<{ category: string }>).every(entry => entry.category === 'posts'))
  assert.ok(((adminListing.activityCounts as Record<string, number>).posts || 0) >= 3)
})

test('public reports are stored for admins while leaving the reported post visible until moderation decides otherwise', async () => {
  const antiBot = await getAgedAntiBotChallenge()

  const { body: createdSubmission, response: createResponse } = await fetchJson('/api/submissions/item-request', {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact_method: 'email',
      contact_value: 'report-target@example.com',
      details: 'Need a wheelbarrow for two days.',
      duration: 'Two days',
      item_needed: 'Wheelbarrow',
      name: 'Report Target',
      neighborhood: 'East side',
      pickup_plan: 'Can pick it up',
    }),
    method: 'POST',
  })

  assert.equal(createResponse.status, 201)
  const createdBoardItem = createdSubmission.boardItem as { id: string, title: string }

  const { body: replyResponse, response: replyCreateResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/interactions`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact_method: 'email',
      contact_value: 'reply@example.com',
      message: 'I might be able to help next week.',
      name: 'Questionable Reply',
    }),
    method: 'POST',
  })

  assert.equal(replyCreateResponse.status, 201)
  const createdReply = replyResponse.interaction as { id: string }

  const { body: itemReport, response: itemReportResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/report`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      details: 'This looks like spam.',
      reason: 'spam',
    }),
    method: 'POST',
  })

  assert.equal(itemReportResponse.status, 201)
  assert.equal(typeof itemReport.reportId, 'string')

  const { body: replyReport, response: replyReportResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/interactions/${createdReply.id}/report`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      details: 'This reply reads unsafe.',
      reason: 'unsafe',
    }),
    method: 'POST',
  })

  assert.equal(replyReportResponse.status, 201)
  assert.equal(typeof replyReport.reportId, 'string')

  const { body: boardAfterReports, response: boardAfterReportsResponse } = await fetchJson(`/api/board/items?query=${encodeURIComponent(createdBoardItem.title)}`, {
    method: 'GET',
  })

  assert.equal(boardAfterReportsResponse.status, 200)
  assert.ok((boardAfterReports.items as Array<{ id: string }>).some(item => item.id === createdBoardItem.id))

  const { body: adminListing, response: adminListingResponse } = await fetchJson('/api/admin/submissions?activityCategory=reports&activityPage=1&activityPageSize=10', {
    headers: {
      'x-admin-key': adminKey,
    },
    method: 'GET',
  })

  assert.equal(adminListingResponse.status, 200)
  assert.ok(((adminListing.activityCounts as Record<string, number>).reports || 0) >= 2)
  assert.ok((adminListing.activity as Array<{ action: string, itemId?: string, interactionId?: string }>).some(entry =>
    entry.action === 'board_item_reported'
    && entry.itemId === createdBoardItem.id,
  ))
  assert.ok((adminListing.activity as Array<{ action: string, interactionId?: string }>).some(entry =>
    entry.action === 'board_interaction_reported'
    && entry.interactionId === createdReply.id,
  ))
})

test('public item detail pages can load a visible post and owners can move posts through fulfilled, closed, and open states without deleting them', async () => {
  const antiBot = await getAgedAntiBotChallenge()

  const { body: createdSubmission, response: createResponse } = await fetchJson('/api/submissions/item-lending', {
    body: JSON.stringify({
      availability: 'Most weekdays after 5 PM',
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      condition: 'Clean and fully working',
      contact: 'lender@example.com',
      guidelines: 'Please return it within three days.',
      item_available: 'Folding ladder',
      name: 'Jordan Lender',
      neighborhood: 'North side',
    }),
    method: 'POST',
  })

  assert.equal(createResponse.status, 201)
  assert.equal(createdSubmission.accepted, true)
  const createdBoardItem = createdSubmission.boardItem as { id: string, resolutionStatus: string }
  const deleteToken = String(createdSubmission.deleteToken)

  assert.equal(createdBoardItem.resolutionStatus, 'open')

  const { body: detailBeforeResolve, response: detailBeforeResolveResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}`, {
    method: 'GET',
  })

  assert.equal(detailBeforeResolveResponse.status, 200)
  assert.equal((detailBeforeResolve.item as { id: string, resolutionStatus: string }).id, createdBoardItem.id)
  assert.equal((detailBeforeResolve.item as { resolutionStatus: string }).resolutionStatus, 'open')

  const { body: fulfilledItem, response: fulfillResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/resolution`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      deleteToken,
      status: 'fulfilled',
    }),
    method: 'POST',
  })

  assert.equal(fulfillResponse.status, 200)
  assert.equal((fulfilledItem.item as { resolutionStatus: string }).resolutionStatus, 'fulfilled')

  const { body: boardAfterResolve, response: boardAfterResolveResponse } = await fetchJson('/api/board/items', {
    method: 'GET',
  })

  assert.equal(boardAfterResolveResponse.status, 200)
  assert.ok((boardAfterResolve.items as Array<{ id: string, resolutionStatus: string }>).some(item =>
    item.id === createdBoardItem.id && item.resolutionStatus === 'fulfilled',
  ))

  const { body: openPosts, response: openResponse } = await fetchJson('/api/board/items?openOnly=true&query=Folding%20ladder&page=2&pageSize=1', {
    method: 'GET',
  })
  assert.equal(openResponse.status, 200)
  assert.deepEqual(openPosts.items, [])
  assert.equal((openPosts.counts as { all: number }).all, 0)
  assert.equal((openPosts.pagination as { totalItems: number }).totalItems, 0)

  const { body: detailAfterResolve, response: detailAfterResolveResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}`, {
    method: 'GET',
  })

  assert.equal(detailAfterResolveResponse.status, 200)
  assert.equal((detailAfterResolve.item as { resolutionStatus: string }).resolutionStatus, 'fulfilled')

  const { body: blockedReply, response: blockedReplyResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/interactions`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact: 'neighbor@example.com',
      message: 'I can come by tomorrow.',
      name: 'Helpful Neighbor',
    }),
    method: 'POST',
  })

  assert.equal(blockedReplyResponse.status, 400)
  assert.equal(blockedReply.message, 'That board item is already closed to new public replies. Reopen it before posting a new response.')

  const { body: reopenedItem, response: reopenResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/resolution`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      deleteToken,
      status: 'open',
    }),
    method: 'POST',
  })

  assert.equal(reopenResponse.status, 200)
  assert.equal((reopenedItem.item as { resolutionStatus: string }).resolutionStatus, 'open')

  const { body: nearbyPosts, response: nearbyResponse } = await fetchJson('/api/board/items', {
    body: JSON.stringify({ kind: 'item-lending', lat: 33.7, lng: -84.3, openOnly: true, query: 'Folding ladder', sort: 'nearby' }),
    method: 'POST',
  })
  assert.equal(nearbyResponse.status, 200)
  assert.deepEqual((nearbyPosts.items as Array<{ id: string }>).map(item => item.id), [createdBoardItem.id])
  assert.equal((nearbyPosts.counts as { all: number }).all, 1)

  const { body: successfulReply, response: successfulReplyResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/interactions`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact: 'neighbor@example.com',
      message: 'I can come by tomorrow.',
      name: 'Helpful Neighbor',
    }),
    method: 'POST',
  })

  assert.equal(successfulReplyResponse.status, 201)
  assert.equal((successfulReply.interaction as { message: string }).message, 'I can come by tomorrow.')

  const { body: closedItem, response: closeResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/resolution`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      deleteToken,
      status: 'closed',
    }),
    method: 'POST',
  })

  assert.equal(closeResponse.status, 200)
  assert.equal((closedItem.item as { resolutionStatus: string }).resolutionStatus, 'closed')
})

test('nearby board sorting prefers matched locations and stores per-post reply notification preferences', async () => {
  const antiBot = await getAgedAntiBotChallenge()

  const { body: atlantaSubmission, response: atlantaResponse } = await fetchJson('/api/submissions/service-request', {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact_method: 'email',
      contact_value: 'atlanta-owner@example.com',
      details: 'Need help carrying boxes into a condo.',
      location: 'Atlanta, GA',
      name: 'Atlanta Owner',
      notification_preference: 'email',
      project_type: 'Moving help',
      timing: 'This weekend',
    }),
    method: 'POST',
  })

  assert.equal(atlantaResponse.status, 201)
  const atlantaBoardItem = atlantaSubmission.boardItem as { id: string }

  const { response: gwinnettResponse } = await fetchJson('/api/submissions/service-request', {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact_method: 'email',
      contact_value: 'gwinnett-owner@example.com',
      details: 'Need help trimming brush.',
      location: 'Lawrenceville, GA',
      name: 'Gwinnett Owner',
      notification_preference: 'none',
      project_type: 'Cleanup',
      timing: 'Next week',
    }),
    method: 'POST',
  })

  assert.equal(gwinnettResponse.status, 201)

  const { body: nearbyBoard, response: nearbyBoardResponse } = await fetchJson('/api/board/items?sort=nearby&lat=33.749&lng=-84.388', {
    method: 'GET',
  })

  assert.equal(nearbyBoardResponse.status, 200)
  assert.equal((nearbyBoard.items as Array<{ id: string }>)[0]?.id, atlantaBoardItem.id)
  assert.ok(typeof (nearbyBoard.items as Array<{ distanceMiles: number | null }>)[0]?.distanceMiles === 'number')

  const { body: privateNearbyBoard, response: privateNearbyResponse } = await fetchJson('/api/board/items', {
    body: JSON.stringify({ lat: '33.749', lng: '-84.388', sort: 'nearby' }),
    method: 'POST',
  })
  assert.equal(privateNearbyResponse.status, 200)
  assert.deepEqual(privateNearbyBoard.items, nearbyBoard.items)
  assert.equal(privateNearbyResponse.headers.get('cache-control'), 'no-store')

  const { response: rejectedNearbyResponse } = await fetchJson('/api/board/items', {
    body: JSON.stringify({ lat: '33.749', lng: '-84.388', sort: 'nearby' }),
    headers: { origin: 'https://untrusted.example' },
    method: 'POST',
  })
  assert.equal(rejectedNearbyResponse.status, 403)

  const storedItemPath = resolve(dataDirectory, '_board', 'items', `${atlantaBoardItem.id}.json`)
  const storedItem = JSON.parse(await readFile(storedItemPath, 'utf8')) as {
    geo?: { label?: string }
    notificationEmail?: string
    notificationPreference?: string
  }

  assert.equal(storedItem.notificationPreference, 'email')
  assert.equal(storedItem.notificationEmail, 'atlanta-owner@example.com')
  assert.equal(storedItem.geo?.label, 'Atlanta, GA')
})

test('structured contact fields work for new posts and replies while reveal endpoints keep returning readable contact text', async () => {
  const antiBot = await getAgedAntiBotChallenge()

  const { body: createdSubmission, response: createResponse } = await fetchJson('/api/submissions/service-request', {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact_method: 'phone',
      contact_note: 'Text first in the evenings',
      contact_value: '(555) 321-9876',
      details: 'Need help moving a bookshelf upstairs.',
      location: 'Maple block',
      name: 'Taylor Poster',
      project_type: 'Moving help',
      timing: 'This Friday night',
    }),
    method: 'POST',
  })

  assert.equal(createResponse.status, 201)
  assert.equal(createdSubmission.accepted, true)
  const createdBoardItem = createdSubmission.boardItem as { id: string }

  const { body: revealedItemContact, response: revealedItemContactResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/contact`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
    }),
    method: 'POST',
  })

  assert.equal(revealedItemContactResponse.status, 200)
  assert.equal(revealedItemContact.contact, 'Phone: (555) 321-9876 (Text first in the evenings)')

  const { body: createdReply, response: createdReplyResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/interactions`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact_method: 'email',
      contact_note: 'Subject line should mention bookshelf help',
      contact_value: 'neighbor@example.com',
      message: 'I can help carry it after 6 PM.',
      name: 'Helpful Neighbor',
    }),
    method: 'POST',
  })

  assert.equal(createdReplyResponse.status, 201)
  const createdInteraction = createdReply.interaction as { id: string }

  const { body: revealedReplyContact, response: revealedReplyContactResponse } = await fetchJson(`/api/board/items/${createdBoardItem.id}/interactions/${createdInteraction.id}/contact`, {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
    }),
    method: 'POST',
  })

  assert.equal(revealedReplyContactResponse.status, 200)
  assert.equal(revealedReplyContact.contact, 'Email: neighbor@example.com (Subject line should mention bookshelf help)')
})

test('public board read budget returns 429 for excess requests', async () => {
  const { resetRateLimitStateForTests } = await import('./security.js')
  resetRateLimitStateForTests()

  try {
    for (let index = 0; index < 120; index++) {
      const response = await fetch(`${baseUrl}/api/board/items`, index % 2
        ? { body: '{}', headers: { 'content-type': 'application/json' }, method: 'POST' }
        : undefined)
      assert.equal(response.status, 200)
      await response.body?.cancel()
    }

    const response = await fetch(`${baseUrl}/api/board/items/00000000-0000-4000-8000-000000000001`)
    assert.equal(response.status, 429)
    assert.ok(Number(response.headers.get('retry-after')) >= 1)
    await response.body?.cancel()
  }
  finally {
    resetRateLimitStateForTests()
  }
})

test('direct admin-key requests have a bounded client quota', async () => {
  const { resetRateLimitStateForTests } = await import('./security.js')
  resetRateLimitStateForTests()

  try {
    for (let index = 0; index < 120; index += 1) {
      const { response } = await fetchJson('/api/admin/submissions', {
        headers: { 'x-admin-key': 'invalid-admin-key' },
      })
      assert.equal(response.status, 401)
    }

    const { response } = await fetchJson('/api/admin/submissions', {
      headers: { 'x-admin-key': adminKey },
    })
    assert.equal(response.status, 429)
    assert.ok(Number(response.headers.get('retry-after')) >= 1)
  }
  finally {
    resetRateLimitStateForTests()
  }
})

test('recipient lists are rejected across board submission email aliases', async () => {
  for (const [kind, contactFields] of [
    ['service-request', { contact_method: 'email', contact_value: 'one+tag@example.com', notification_email: 'one@example.com,two@example.com', notification_preference: 'email' }],
    ['item-request', { contact_method: 'email', contact_value: 'one@example.com;two@example.com' }],
    ['item-lending', { contact: 'one@example.com,two@example.com', contact_method: 'email' }],
  ] as const) {
    const beforeFiles = await listFiles(resolve(dataDirectory, kind))
    const antiBot = await getAgedAntiBotChallenge()
    const { response } = await fetchJson(`/api/submissions/${kind}`, {
      body: JSON.stringify({
        challengeIssuedAt: String(antiBot.issuedAt),
        challengeToken: antiBot.token,
        name: 'Test Author',
        project_type: 'Community project',
        location: 'Near the library',
        timing: 'Next week',
        details: 'Synthetic board submission.',
        item_needed: 'Ladder',
        duration: 'Two days',
        pickup_plan: 'Pickup',
        neighborhood: 'East side',
        item_available: 'Ladder',
        availability: 'Next week',
        condition: 'Good',
        guidelines: 'Return after use',
        ...contactFields,
      }),
      method: 'POST',
    })
    assert.equal(response.status, 400)
    assert.deepEqual(await listFiles(resolve(dataDirectory, kind)), beforeFiles)
  }
})

test('a reply to a previously stored recipient list does not send owner mail', async () => {
  const antiBot = await getAgedAntiBotChallenge()
  const { body, response } = await fetchJson('/api/submissions/service-request', {
    body: JSON.stringify({
      challengeIssuedAt: String(antiBot.issuedAt),
      challengeToken: antiBot.token,
      contact_method: 'email',
      contact_value: 'owner@example.com',
      details: 'Synthetic board post.',
      location: 'Near the library',
      name: 'Owner',
      notification_preference: 'email',
      project_type: 'Community project',
      timing: 'Next week',
    }),
    method: 'POST',
  })
  assert.equal(response.status, 201)

  const itemId = (body.boardItem as { id: string }).id
  const itemPath = resolve(dataDirectory, '_board', 'items', `${itemId}.json`)
  const storedItem = JSON.parse(await readFile(itemPath, 'utf8')) as Record<string, unknown>
  storedItem.notificationEmail = 'one@example.com,two@example.com'
  await writeFile(itemPath, `${JSON.stringify(storedItem)}\n`)

  const captureDirectory = await mkdtemp(join(tmpdir(), 'np-stored-mail-'))
  env.BOARD_EMAIL_CAPTURE_DIR = captureDirectory
  env.ENABLE_BOARD_REPLY_NOTIFICATION_EMAILS = 'true'

  try {
    const replyChallenge = await getAgedAntiBotChallenge()
    const { response: replyResponse } = await fetchJson(`/api/board/items/${itemId}/interactions`, {
      body: JSON.stringify({
        challengeIssuedAt: String(replyChallenge.issuedAt),
        challengeToken: replyChallenge.token,
        contact: 'neighbor@example.com',
        message: 'I can help next week.',
        name: 'Neighbor',
      }),
      method: 'POST',
    })
    assert.equal(replyResponse.status, 201)
    assert.deepEqual(await listFiles(captureDirectory), [])
  }
  finally {
    delete env.BOARD_EMAIL_CAPTURE_DIR
    env.ENABLE_BOARD_REPLY_NOTIFICATION_EMAILS = 'false'
    await rm(captureDirectory, { force: true, recursive: true })
  }
})
