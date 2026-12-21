<script setup lang="ts">
import type {
  AntiBotChallenge,
  AuthResponse,
  BoardBootstrapResponse,
  ViewerAccount,
} from '~/utils/board'
import type { AdminSessionResponse } from '~/utils/admin'

import { getBoardApiErrorState } from '~/utils/boardUi'
import { getAdminEndpoint } from '~/utils/admin'
import {
  isAntiBotChallenge,
  isAntiBotChallengeExpired,
  markAntiBotChallengeObserved,
  waitForAntiBotChallengeMinimumAge,
} from '~/utils/antiBot'
import { getBoardEndpoint } from '~/utils/board'

type AuthTab = 'login' | 'register'

interface FormErrorState {
  detail: string
  message: string
}

function isViewerAccount(value: unknown): value is ViewerAccount {
  return Boolean(
    value
    && typeof value === 'object'
    && 'id' in value
    && typeof value.id === 'string'
    && 'displayName' in value
    && typeof value.displayName === 'string'
    && 'email' in value
    && typeof value.email === 'string'
    && 'isAdmin' in value
    && typeof value.isAdmin === 'boolean',
  )
}

definePageMeta({
  layout: 'home',
})

useSeoMeta({
  title: 'Optional account',
  description:
    'Create or sign in to an optional account for repeat participation on the live community board.',
})

const runtimeConfig = useRuntimeConfig()
const route = useRoute()
const router = useRouter()

const hasHydrated = ref(false)
const antiBotChallenge = ref<AntiBotChallenge | null>(null)
const viewer = ref<ViewerAccount | null>(null)
const adminSessionActive = ref(false)
const bootstrapLoaded = ref(false)
const securityError = ref<FormErrorState | null>(null)
const authNotice = ref('')
const authError = ref<FormErrorState | null>(null)
const authPending = ref(false)
const logoutPending = ref(false)
const authTab = ref<AuthTab>('register')

const registerForm = reactive({
  'bot-field': '',
  'displayName': '',
  'email': '',
  'password': '',
})

const loginForm = reactive({
  'bot-field': '',
  'email': '',
  'password': '',
})

const activeForm = computed(() => authTab.value === 'register' ? registerForm : loginForm)
const accountUiReady = computed(
  () => hasHydrated.value && bootstrapLoaded.value,
)
const showAdminSessionCard = computed(
  () => accountUiReady.value && adminSessionActive.value && !viewer.value,
)

function getQueryValue(value: unknown) {
  if (Array.isArray(value))
    return getQueryValue(value[0])

  return typeof value === 'string' ? value : ''
}

function parseAuthTab(value: string): AuthTab {
  return value === 'login' ? 'login' : 'register'
}

function syncAuthTabFromRoute() {
  const nextAuthTab = parseAuthTab(getQueryValue(route.query.tab))

  if (nextAuthTab === authTab.value)
    return false

  authTab.value = nextAuthTab
  authNotice.value = ''
  authError.value = null
  return true
}

async function pushAuthTab(nextTab: AuthTab) {
  if (
    nextTab === authTab.value
    && getQueryValue(route.query.tab) === (nextTab === 'register' ? '' : nextTab)
  ) {
    return
  }

  await router.push({
    hash: route.hash,
    path: route.path,
    query: {
      ...route.query,
      tab: nextTab === 'register' ? undefined : nextTab,
    },
  })
}

function applyServerContext(payload: unknown) {
  if (!payload || typeof payload !== 'object')
    return

  const record = payload as Record<string, unknown>

  if (isAntiBotChallenge(record.antiBot))
    antiBotChallenge.value = markAntiBotChallengeObserved(record.antiBot)

  if (record.viewer === null)
    viewer.value = null
  else if (isViewerAccount(record.viewer))
    viewer.value = record.viewer
}

async function loadBootstrap() {
  const endpoint = getBoardEndpoint(
    runtimeConfig.public.apiBaseUrl,
    'bootstrap',
  )

  try {
    const response = await $fetch<BoardBootstrapResponse>(endpoint, {
      credentials: 'include',
    })

    applyServerContext(response)
    securityError.value = null
  }
  catch (error) {
    securityError.value = getBoardApiErrorState(error, 'Unable to initialize board security right now.', applyServerContext)
  }
  finally {
    bootstrapLoaded.value = true
  }
}

async function ensureAntiBotReady() {
  if (
    !antiBotChallenge.value
    || isAntiBotChallengeExpired(antiBotChallenge.value)
  ) {
    await loadBootstrap()
  }

  if (!antiBotChallenge.value)
    throw new Error('Missing anti-bot challenge.')

  await waitForAntiBotChallengeMinimumAge(antiBotChallenge.value)
}

async function protectedPost<T>(
  endpoint: string,
  body: Record<string, string>,
) {
  await ensureAntiBotReady()

  return $fetch<T>(endpoint, {
    body: {
      ...body,
      challengeIssuedAt: String(antiBotChallenge.value?.issuedAt || ''),
      challengeToken: antiBotChallenge.value?.token || '',
    },
    credentials: 'include',
    method: 'POST',
  })
}

async function registerAccount() {
  const endpoint = getBoardEndpoint(
    runtimeConfig.public.apiBaseUrl,
    'account/register',
  )
  authPending.value = true
  authError.value = null
  authNotice.value = ''

  try {
    const response = await protectedPost<AuthResponse>(endpoint, registerForm)
    applyServerContext(response)

    registerForm.password = ''
    authNotice.value = 'Account ready.'
  }
  catch (error) {
    authError.value = getBoardApiErrorState(error, 'We could not create an account right now.', applyServerContext)
  }
  finally {
    authPending.value = false
  }
}

async function loginAccount() {
  const endpoint = getBoardEndpoint(
    runtimeConfig.public.apiBaseUrl,
    'account/login',
  )
  authPending.value = true
  authError.value = null
  authNotice.value = ''

  try {
    const response = await protectedPost<AuthResponse>(endpoint, loginForm)
    applyServerContext(response)

    loginForm.password = ''
    authNotice.value = 'Signed in.'
  }
  catch (error) {
    authError.value = getBoardApiErrorState(error, 'We could not sign you in right now.', applyServerContext)
  }
  finally {
    authPending.value = false
  }
}

async function logoutAccount() {
  const endpoint = getBoardEndpoint(
    runtimeConfig.public.apiBaseUrl,
    'account/logout',
  )
  logoutPending.value = true
  authError.value = null
  authNotice.value = ''

  try {
    const response = await $fetch<{ antiBot?: AntiBotChallenge, ok: boolean }>(
      endpoint,
      {
        credentials: 'include',
        method: 'POST',
      },
    )

    applyServerContext(response)
    viewer.value = null
    authNotice.value = 'Signed out.'
  }
  catch (error) {
    authError.value = getBoardApiErrorState(error, 'We could not sign you out right now.', applyServerContext)
  }
  finally {
    logoutPending.value = false
  }
}

onMounted(async () => {
  hasHydrated.value = true
  syncAuthTabFromRoute()
  await Promise.allSettled([
    loadBootstrap(),
    $fetch<AdminSessionResponse>(
      getAdminEndpoint(runtimeConfig.public.apiBaseUrl, 'session'),
      {
        credentials: 'include',
      },
    ).then(() => {
      adminSessionActive.value = true
    }),
  ])
})

watch(
  () => getQueryValue(route.query.tab),
  () => {
    if (!hasHydrated.value)
      return

    syncAuthTabFromRoute()
  },
)
</script>

<template>
  <div class="container auth-page">
    <header class="page-header">
      <h1>Account</h1>
    </header>
    <div class="account-panel surface">
      <p v-if="!accountUiReady" role="status">Loading account...</p>
      <p v-else-if="securityError" class="notice notice--error" role="alert">
        {{ securityError.message }} {{ securityError.detail }}
        <button type="button" class="button button--quiet" @click="loadBootstrap">Retry</button>
      </p>
      <p v-if="authNotice" class="notice notice--success" role="status">{{ authNotice }}</p>
      <p v-if="authError" class="notice notice--error" role="alert">{{ authError.message }} {{ authError.detail }}</p>

      <template v-if="accountUiReady && viewer">
        <div class="account-identity">
          <strong>{{ viewer.displayName }}</strong>
          <span>{{ viewer.email }}</span>
        </div>
        <details class="inline-options">
          <summary>Account ID</summary>
          <code>{{ viewer.id }}</code>
        </details>
        <NuxtLink v-if="viewer.isAdmin" class="button button--primary" prefetch-on="interaction" to="/admin">
          Admin review
        </NuxtLink>
        <button class="button button--secondary" :disabled="logoutPending" type="button" @click="logoutAccount">
          {{ logoutPending ? 'Signing out...' : 'Sign out' }}
        </button>
      </template>
      <template v-else-if="showAdminSessionCard">
        <p>Admin session active</p>
        <NuxtLink class="button button--primary" prefetch-on="interaction" to="/admin">Admin review</NuxtLink>
      </template>
      <template v-else-if="accountUiReady">
        <div class="account-tabs" role="group" aria-label="Account access">
          <button class="button button--quiet" type="button" :aria-pressed="authTab === 'register'" :disabled="authPending" @click="pushAuthTab('register')">
            Register
          </button>
          <button class="button button--quiet" type="button" :aria-pressed="authTab === 'login'" :disabled="authPending" @click="pushAuthTab('login')">
            Sign in
          </button>
        </div>
        <form
          :key="authTab"
          class="account-form"
          :aria-label="authTab === 'register' ? 'Create account' : 'Sign in'"
          :aria-busy="authPending"
          @submit.prevent="authTab === 'register' ? registerAccount() : loginAccount()"
        >
          <div class="sr-only" aria-hidden="true" inert>
            <label>Do not fill this field if you are human.
              <input v-model="activeForm['bot-field']" autocomplete="off" name="bot-field" type="text">
            </label>
          </div>
          <label v-if="authTab === 'register'" class="field">
            <span class="field__label">Display name</span>
            <input v-model="registerForm.displayName" autocomplete="name" name="name" minlength="2" maxlength="80" required type="text">
          </label>
          <label class="field">
            <span class="field__label">Email</span>
            <input v-model="activeForm.email" autocomplete="username" name="email" required type="email">
          </label>
          <label class="field">
            <span class="field__label">
              Password
              <span v-if="authTab === 'register'" class="field__optional">(12–120 characters)</span>
            </span>
            <input
              v-model="activeForm.password"
              name="password"
              :autocomplete="authTab === 'register' ? 'new-password' : 'current-password'"
              :minlength="authTab === 'register' ? 12 : undefined"
              maxlength="120"
              required
              type="password"
            >
          </label>
          <button class="button button--primary" :disabled="authPending" type="submit">
            <template v-if="authTab === 'register'">{{ authPending ? 'Creating account...' : 'Create account' }}</template>
            <template v-else>{{ authPending ? 'Signing in...' : 'Sign in' }}</template>
          </button>
        </form>
      </template>
    </div>
  </div>
</template>

<style scoped>
.account-panel,
.account-form {
  display: grid;
  gap: 1rem;
  overflow-wrap: anywhere;
}

.account-panel {
  padding: var(--page-surface-padding);
}

.account-identity {
  display: grid;
  gap: 0.125rem;
}

.account-identity strong {
  color: var(--site-heading);
  font-size: var(--text-lg);
}

.account-identity span,
.account-panel code {
  color: var(--site-subtle);
  font-size: var(--text-sm);
}

.account-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-radius: var(--radius-md);
  background: var(--site-surface-soft);
  border: 1px solid var(--card-border);
  padding: 0.25rem;
}

.account-tabs .button {
  padding-inline: 0.375rem;
  border-radius: var(--radius-sm);
}

.account-tabs .button[aria-pressed='true'] {
  background: var(--site-accent-soft);
  color: var(--site-heading);
  box-shadow: inset 0 0 0 1px var(--site-border-strong);
}
</style>
