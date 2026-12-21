import type { SubmissionKind } from './submissions'

import { submissionKinds } from './submissions'

export interface BoardFormErrorState {
  detail: string
  message: string
}

export interface BoardFormStatus {
  error: BoardFormErrorState | null
  pending: boolean
  success: boolean
}

export interface BoardReplyDraft {
  'bot-field': string
  'contact_method': 'email' | 'phone'
  'contact_note': string
  'contact_value': string
  'message': string
  'name': string
}

export function formatBoardDate(value: string) {
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

export function getReplyActionLabel(kind: SubmissionKind) {
  if (kind === submissionKinds.service)
    return 'Offer help'

  if (kind === submissionKinds.itemRequest)
    return 'I can lend this'

  return 'I am interested'
}

export function getContactActionLabel(kind: SubmissionKind) {
  if (kind === submissionKinds.itemLending)
    return 'Reveal lender contact'

  return 'Reveal contact'
}

export function getRevealKey(itemId: string, interactionId?: string) {
  return interactionId ? `${itemId}:${interactionId}` : itemId
}

export function getInteractionDeleteKey(itemId: string, interactionId: string) {
  return `${itemId}:${interactionId}`
}

export function getBoardDetailPath(itemId: string) {
  return `/posts/${encodeURIComponent(itemId)}`
}

export function getBoardApiErrorState(
  error: unknown,
  fallbackMessage: string,
  applyServerContext?: (payload: unknown) => void,
): BoardFormErrorState {
  let statusCode: number | null = null
  let serverMessage = ''

  if (error && typeof error === 'object') {
    if ('status' in error && typeof error.status === 'number')
      statusCode = error.status

    if ('data' in error) {
      const data = (error as { data?: unknown }).data
      applyServerContext?.(data)

      if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string')
        serverMessage = data.message
    }
  }

  if (statusCode === 429) {
    return {
      message: serverMessage || 'Too many requests.',
      detail: 'Wait a moment before trying again.',
    }
  }

  return {
    message: serverMessage || fallbackMessage,
    detail: statusCode == null && !serverMessage ? 'Check your connection and try again.' : '',
  }
}
