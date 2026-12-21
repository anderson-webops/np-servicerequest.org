<script setup lang="ts">
import type { BoardItem, BoardItemsResponse } from '~/utils/board'
import type { SubmissionKind } from '~/utils/submissions'
import { useBoardSubmission } from '~/composables/useBoardSubmission'
import { getBoardEndpoint } from '~/utils/board'
import { getBoardDetailPath } from '~/utils/boardUi'
import { formatRelativeTime, formatReplyCount, getPostType } from '~/utils/postTypes'

const props = defineProps<{
  kind: SubmissionKind
  pendingLabel: string
  submitLabel: string
  successText: string
  title: string
}>()

const { loadBootstrap, replyEmailsAvailable, securityError, status, submit, temporaryAccess } = useBoardSubmission(props.kind)
const runtimeConfig = useRuntimeConfig()
const formElement = ref<HTMLFormElement | null>(null)
const resultElement = ref<HTMLElement | null>(null)
const formVersion = ref(0)
const draftSaved = ref(false)
const recentItems = ref<BoardItem[]>([])
const postType = getPostType(props.kind)
const draftStorageKey = `np_sr_submission_draft:${props.kind}`
const categoryHeading = {
  'service-request': 'Recent service projects',
  'item-request': 'Recent borrow requests',
  'item-lending': 'Recent lending offers',
}[props.kind]
let restoring = false

function clearStoredDraft() {
  draftSaved.value = false
  try {
    window.localStorage.removeItem(draftStorageKey)
  }
  catch {
    return
  }
}

function persistDraft() {
  if (!formElement.value || restoring || status.pending)
    return

  const draft: Record<string, string> = {}
  const data = new FormData(formElement.value)
  for (const [key, value] of data) {
    if (typeof value !== 'string' || !value.trim() || key === 'bot-field')
      continue
    if (key === 'notification_email' && data.get('notification_preference') !== 'email')
      continue
    if (key === 'contact_method' && value === 'email')
      continue

    draft[key] = value
  }

  if (!Object.keys(draft).length) {
    clearStoredDraft()
    return
  }

  try {
    window.localStorage.setItem(draftStorageKey, JSON.stringify(draft))
    draftSaved.value = true
  }
  catch {
    draftSaved.value = false
  }
}

async function restoreDraft() {
  const form = formElement.value
  if (!form)
    return

  restoring = true
  try {
    const stored = window.localStorage.getItem(draftStorageKey)
    if (!stored)
      return

    const draft: unknown = JSON.parse(stored)
    if (!draft || typeof draft !== 'object' || Array.isArray(draft))
      return

    const fields = Object.entries(draft).filter((entry): entry is [string, string] =>
      entry[0] !== 'bot-field' && typeof entry[1] === 'string' && Boolean(entry[1].trim()),
    )
    draftSaved.value = fields.some(([key, value]) =>
      !(key === 'contact_method' && value === 'email') && !(key === 'notification_preference' && value === 'none'),
    )
    for (const [key, value] of fields) {
      const field = form.elements.namedItem(key)
      if (field instanceof HTMLSelectElement) {
        field.value = value
        field.dispatchEvent(new Event('change', { bubbles: true }))
      }
      if (field instanceof HTMLInputElement && field.type === 'checkbox') {
        field.checked = field.value === value
        field.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }
    await nextTick()
    for (const [key, value] of fields) {
      const field = form.elements.namedItem(key)
      if ((field instanceof HTMLInputElement && field.type !== 'checkbox') || field instanceof HTMLTextAreaElement)
        field.value = value
    }
  }
  catch {
    return
  }
  finally {
    restoring = false
  }
}

async function resetForm() {
  clearStoredDraft()
  status.error = null
  status.success = false
  status.itemId = null
  formVersion.value++
  await nextTick()
  formElement.value?.querySelector<HTMLElement>('.field input, .field select')?.focus()
}

async function loadRecentPosts() {
  const endpoint = getBoardEndpoint(runtimeConfig.public.apiBaseUrl, 'items')
  try {
    const response = await $fetch<BoardItemsResponse>(endpoint, {
      credentials: 'include',
      query: { kind: props.kind, pageSize: 3, sort: 'recent-activity' },
    })
    recentItems.value = response.items
  }
  catch {
    recentItems.value = []
  }
}

async function submitForm(event: Event) {
  const response = await submit(event)
  if (response) {
    clearStoredDraft()
    void loadRecentPosts()
  }
  await nextTick()
  resultElement.value?.focus({ preventScroll: true })
  resultElement.value?.scrollIntoView({ block: 'center' })
}

onMounted(() => {
  void loadBootstrap()
  void loadRecentPosts()
  void restoreDraft()
})
</script>

<template>
  <div class="submission-page container container--narrow">
    <header class="page-header">
      <h1>
        <span aria-hidden="true" class="row-icon"><span :class="postType.icon" /></span>
        {{ title }}
      </h1>
    </header>

    <div v-if="status.success && status.itemId" ref="resultElement" class="submission-result surface" role="status" tabindex="-1">
      <p>
        <span aria-hidden="true" class="i-carbon-checkmark-filled" />
        {{ successText }}
      </p>
      <p v-if="temporaryAccess">This browser can only manage the post until the page reloads.</p>
      <div>
        <NuxtLink class="button button--primary" prefetch-on="interaction" :to="getBoardDetailPath(status.itemId)">
          View your post
        </NuxtLink>
        <button class="button button--quiet" type="button" @click="resetForm">Post another</button>
      </div>
    </div>

    <form
      v-else
      :key="formVersion"
      ref="formElement"
      class="submission-form surface"
      :aria-busy="status.pending"
      @change="persistDraft"
      @input="persistDraft"
      @submit.prevent="submitForm"
    >
      <div v-if="status.error" ref="resultElement" class="notice notice--error" role="alert" tabindex="-1">
        <p class="notice__title">{{ status.error.message }}</p>
        <p v-if="status.error.detail">{{ status.error.detail }}</p>
      </div>
      <div v-else-if="securityError" class="notice notice--error" role="alert">
        {{ securityError.message }} {{ securityError.detail }}
        <button type="button" class="button button--quiet" @click="loadBootstrap">Retry</button>
      </div>

      <div class="sr-only" inert aria-hidden="true">
        <label>Do not fill this field if you are human.
          <input autocomplete="off" name="bot-field" type="text">
        </label>
      </div>
      <PlaceSuggestions />
      <slot />
      <BoardContactFields :reply-emails-available="replyEmailsAvailable" />

      <div class="submission-form__actions">
        <button class="button button--primary" :disabled="status.pending" type="submit">
          {{ status.pending ? pendingLabel : submitLabel }}
        </button>
        <button v-if="draftSaved" class="button button--quiet" :disabled="status.pending" type="button" @click="resetForm">
          Clear draft
        </button>
      </div>
    </form>

    <aside v-if="recentItems.length && !status.success" class="recent-posts" aria-labelledby="submission-activity-heading">
      <h2 id="submission-activity-heading" class="section-title">{{ categoryHeading }}</h2>
      <ul class="surface">
        <li v-for="recent in recentItems" :key="recent.id">
          <NuxtLink :to="getBoardDetailPath(recent.id)" prefetch-on="interaction">
            <span>{{ recent.title }}</span>
            <small>{{ formatRelativeTime(recent.createdAt) }} · {{ formatReplyCount(recent.interactionCount) }}</small>
          </NuxtLink>
        </li>
      </ul>
      <NuxtLink class="back-link" prefetch-on="interaction" :to="`/?filter=${kind}#live-board`">
        See all on the board
        <span aria-hidden="true" class="i-carbon-arrow-right" />
      </NuxtLink>
    </aside>
  </div>
</template>

<style scoped>
.submission-page h1,
.submission-result p,
.submission-result > div,
.submission-form__actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.submission-page .row-icon {
  font-size: 1.125rem;
}

.submission-form,
.submission-result {
  display: grid;
  gap: 1.25rem;
  padding: var(--page-surface-padding);
}

.submission-result p:first-child {
  color: var(--site-success-text);
  font-weight: 650;
}

.submission-form__actions,
.submission-result > div {
  flex-wrap: wrap;
}

.recent-posts {
  display: grid;
  gap: 0.875rem;
  margin-top: 1.75rem;
}

.recent-posts li + li {
  border-top: 1px solid var(--divider);
}

.recent-posts li a {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 0.125rem 1rem;
  flex-wrap: wrap;
  padding: 0.875rem 1rem;
  color: var(--site-heading);
  font-weight: 600;
  text-decoration: none;
  overflow-wrap: anywhere;
}

.recent-posts li a:hover span {
  text-decoration: underline;
}

.recent-posts small {
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--site-subtle);
}

@media (max-width: 30rem) {
  .submission-form__actions,
  .submission-result > div {
    gap: 0.25rem;
  }

  .submission-form__actions .button,
  .submission-result .button {
    width: 100%;
  }
}
</style>
