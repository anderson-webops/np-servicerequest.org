<script setup lang="ts">
import type { ServiceDirectoryEntry, ServiceDirectoryMatch } from '~/utils/serviceDirectory'

defineProps<{
  compact?: boolean
  sites: (ServiceDirectoryEntry | ServiceDirectoryMatch)[]
}>()
</script>

<template>
  <ul class="directory-list surface">
    <li v-for="site in sites" :key="site.id">
      <a class="directory-link" :href="site.opportunityUrl" rel="noreferrer" target="_blank">
        <span v-if="compact" class="row-icon" aria-hidden="true"><span class="i-carbon-location" /></span>
        <span class="directory-link__content">
          <strong>{{ site.name }}</strong>
          <span v-if="compact">{{ site.coverageLabel }}</span>
          <span v-else>{{ site.summary }}</span>
          <span v-if="'distanceMiles' in site && site.distanceMiles != null">
            {{ site.distanceMiles.toFixed(1) }} mi away
          </span>
        </span>
        <span class="i-carbon-arrow-up-right" aria-hidden="true" />
      </a>
    </li>
  </ul>
</template>

<style scoped>
.directory-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.directory-list li + li {
  border-top: 1px solid var(--divider);
}

.directory-link {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  padding: 1rem;
  color: var(--site-subtle);
  font-size: var(--text-sm);
  text-decoration: none;
  border-radius: var(--radius-md);
}

.directory-link__content {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 0.125rem;
  overflow-wrap: anywhere;
}

.directory-link strong {
  color: var(--site-heading);
  font-size: var(--text-md);
  font-weight: 650;
}

.directory-link:is(:hover, :focus-visible) strong {
  color: var(--site-link-hover);
  text-decoration: underline;
}
</style>
