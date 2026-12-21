<script setup lang="ts">
const colorMode = useColorMode()
const { scheme, schemes } = useThemeScheme()
const modes = [
  { value: 'system', label: 'System', icon: 'i-carbon-contrast' },
  { value: 'light', label: 'Light', icon: 'i-carbon-sun' },
  { value: 'dark', label: 'Dark', icon: 'i-carbon-moon' },
]
</script>

<template>
  <OverlayPanel label="Appearance">
    <template #icon>
      <span aria-hidden="true" class="i-carbon-paint-brush" />
    </template>
    <div class="appearance__modes" role="group" aria-label="Color mode">
      <button
        v-for="mode in modes"
        :key="mode.value"
        class="button button--quiet"
        type="button"
        :aria-pressed="colorMode.preference === mode.value"
        @click="colorMode.preference = mode.value"
      >
        <span :class="mode.icon" aria-hidden="true" />
        {{ mode.label }}
      </button>
    </div>
    <div role="group" aria-label="Color scheme">
      <button
        v-for="option in schemes"
        :key="option.id"
        class="button button--quiet appearance__scheme"
        type="button"
        :aria-pressed="scheme === option.id"
        @click="scheme = option.id"
      >
        <span
          aria-hidden="true"
          class="appearance__swatch"
          :style="{ background: option.swatches.light.surface, borderColor: option.swatches.light.accent }"
        />
        {{ option.label }}
        <span v-if="scheme === option.id" class="i-carbon-checkmark" aria-hidden="true" />
      </button>
    </div>
  </OverlayPanel>
</template>

<style scoped>
.appearance__modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-radius: var(--radius-md);
  background: var(--site-surface-soft);
}

.appearance__modes .button {
  flex-wrap: wrap;
  padding: 0.5rem 0.25rem;
}

.appearance__modes [aria-pressed='true'] {
  background: var(--site-button-bg);
  color: var(--site-button-text);
}

.appearance__scheme {
  width: 100%;
  min-height: 2.75rem;
  justify-content: flex-start;
  gap: 0.75rem;
}

.appearance__scheme[aria-pressed='true'] {
  background: var(--site-accent-soft);
}

.appearance__scheme .i-carbon-checkmark {
  margin-left: auto;
}

.appearance__swatch {
  width: 1.25rem;
  height: 1.25rem;
  border: 0.35rem solid;
  border-radius: 50%;
}
</style>
