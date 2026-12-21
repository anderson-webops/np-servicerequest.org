import type { AntiBotChallenge, BoardBootstrapResponse, SubmissionResponse } from '~/utils/board'
import { isAntiBotChallenge, isAntiBotChallengeExpired, markAntiBotChallengeObserved, waitForAntiBotChallengeMinimumAge } from '~/utils/antiBot'
import { getBoardEndpoint, rememberBoardDeleteToken } from '~/utils/board'
import { getBoardApiErrorState } from '~/utils/boardUi'
import type { SubmissionKind } from '~/utils/submissions'
import { getSubmissionEndpoint } from '~/utils/submissions'

export interface FormErrorState {
  detail: string
  message: string
}

export interface FormStatus {
  error: FormErrorState | null
  itemId: string | null
  pending: boolean
  success: boolean
}

export function useBoardSubmission(kind: SubmissionKind) {
  const runtimeConfig = useRuntimeConfig()

  const antiBotChallenge = ref<AntiBotChallenge | null>(null)
  const securityError = ref<FormErrorState | null>(null)
  const replyEmailsAvailable = ref(false)
  const temporaryAccess = ref(false)
  const status = reactive<FormStatus>({
    error: null,
    itemId: null,
    pending: false,
    success: false,
  })

  function applyServerContext(payload: unknown) {
    if (!payload || typeof payload !== 'object')
      return

    const record = payload as Record<string, unknown>

    if (isAntiBotChallenge(record.antiBot))
      antiBotChallenge.value = markAntiBotChallengeObserved(record.antiBot)
  }

  async function loadBootstrap() {
    const endpoint = getBoardEndpoint(runtimeConfig.public.apiBaseUrl, 'bootstrap')

    try {
      const response = await $fetch<BoardBootstrapResponse>(endpoint, {
        credentials: 'include',
      })

      applyServerContext(response)
      replyEmailsAvailable.value = response.replyEmailsAvailable !== false
      securityError.value = null
    }
    catch (error) {
      securityError.value = getBoardApiErrorState(error, 'Unable to initialize board security right now.', applyServerContext)
    }
  }

  async function ensureAntiBotReady() {
    if (!antiBotChallenge.value || isAntiBotChallengeExpired(antiBotChallenge.value))
      await loadBootstrap()

    if (!antiBotChallenge.value)
      throw new Error('Missing anti-bot challenge.')

    await waitForAntiBotChallengeMinimumAge(antiBotChallenge.value)
  }

  async function submit(event: Event) {
    const form = event.currentTarget

    if (!(form instanceof HTMLFormElement) || status.pending)
      return null

    const endpoint = getSubmissionEndpoint(runtimeConfig.public.apiBaseUrl, kind)
    status.pending = true
    status.success = false
    status.error = null
    status.itemId = null

    const payload = Object.fromEntries(
      Array.from(new FormData(form).entries()).map(([key, value]) => [key, typeof value === 'string' ? value : '']),
    )

    try {
      await ensureAntiBotReady()

      const response = await $fetch<SubmissionResponse>(endpoint, {
        body: {
          ...payload,
          challengeIssuedAt: String(antiBotChallenge.value?.issuedAt || ''),
          challengeToken: antiBotChallenge.value?.token || '',
        },
        credentials: 'include',
        method: 'POST',
      })

      applyServerContext(response)

      if (!response.ok || !response.accepted || !response.boardItem?.id) {
        status.error = { message: 'Your post was not published.', detail: 'Review the form and try again.' }
        return null
      }

      temporaryAccess.value = response.deleteToken
        ? rememberBoardDeleteToken(response.boardItem.id, response.deleteToken) === false
        : false
      status.itemId = response.boardItem.id
      status.success = true
      return response
    }
    catch (error) {
      status.error = getBoardApiErrorState(error, 'We could not send your submission right now.', applyServerContext)
      return null
    }
    finally {
      status.pending = false
    }
  }

  return {
    loadBootstrap,
    replyEmailsAvailable,
    securityError,
    temporaryAccess,
    status,
    submit,
  }
}
