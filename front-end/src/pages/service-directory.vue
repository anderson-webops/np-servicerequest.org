<script setup lang="ts">
import {
  areaSpecificServiceSites,
  nationwideServiceSites,
} from '~/utils/serviceDirectory'

definePageMeta({
  layout: 'home',
})

useSeoMeta({
  title: 'Service directory',
  description: 'Atlanta-area volunteer organizations and nationwide service opportunities.',
})
</script>

<template>
  <div class="container container--narrow">
    <header class="page-header directory-heading">
      <h1>Service directory</h1>
      <NuxtLink class="button button--secondary" prefetch-on="interaction" to="/service-search">
        <span aria-hidden="true" class="i-carbon-location" />
        Local search
      </NuxtLink>
    </header>
    <section aria-labelledby="regional-heading">
      <h2 id="regional-heading" class="section-title">Metro Atlanta</h2>
      <DirectoryList :sites="areaSpecificServiceSites" />
    </section>
    <section aria-labelledby="national-heading">
      <h2 id="national-heading" class="section-title">Nationwide</h2>
      <DirectoryList :sites="nationwideServiceSites" />
    </section>
  </div>
</template>

<style scoped>
.directory-heading {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
}

.directory-heading .button {
  border-radius: 99rem;
  border-color: var(--card-border);
  min-height: 2.5rem;
}

.section-title {
  margin-bottom: 0.75rem;
}

section + section {
  margin-top: 1.5rem;
}
</style>
