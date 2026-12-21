<script setup lang="ts">
defineProps<{ label: string }>()

const dialog = ref<HTMLDialogElement | null>(null)
const dialogId = useId()
</script>

<template>
  <button
    type="button"
    aria-haspopup="dialog"
    :aria-controls="dialogId"
    class="panel-trigger"
    @click="dialog?.showModal()"
  >
    <slot name="icon" />
    {{ label }}
  </button>
  <dialog
    :id="dialogId"
    ref="dialog"
    class="panel surface"
    :aria-label="label"
    @click.self="dialog?.close()"
  >
    <div class="panel__body">
      <div class="panel__head">
        <h2 class="section-title">{{ label }}</h2>
        <button class="button button--quiet" type="button" :aria-label="`Close ${label.toLowerCase()}`" @click="dialog?.close()">
          <span aria-hidden="true" class="i-carbon-close" />
        </button>
      </div>
      <slot />
    </div>
  </dialog>
</template>

<style scoped>
.panel-trigger {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  min-height: 2.75rem;
  color: var(--site-subtle);
  font-weight: 550;
  cursor: pointer;
}

.panel-trigger:hover {
  text-decoration: underline;
}

.panel {
  position: fixed;
  width: min(22rem, calc(100vw - 2rem));
  max-height: calc(100dvh - 2rem);
  margin: auto;
  padding: 0;
  color: var(--site-text);
  box-shadow: var(--site-shadow-strong);
}

.panel__body {
  display: grid;
  gap: 0.75rem;
  padding: 0.75rem 1rem 1rem;
}

.panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>
