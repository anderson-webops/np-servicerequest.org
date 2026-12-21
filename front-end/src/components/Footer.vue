<script setup lang="ts">
const route = useRoute()
</script>

<template>
  <footer class="site-footer container">
    <NuxtLink v-if="route.name !== 'service-directory' && route.name !== 'service-search'" class="site-footer__link" prefetch-on="interaction" to="/service-search">
      <span class="i-carbon-location" aria-hidden="true" />
      Local service search
    </NuxtLink>
    <ThemeSchemePicker />
  </footer>
</template>

<style scoped>
.site-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.25rem;
  max-width: var(--content-board);
  padding-bottom: calc(var(--page-block-end) + 0.75rem);
  font-size: var(--text-xs);
}

.site-footer__link {
  display: inline-flex;
  align-items: center;
  margin-right: auto;
  gap: 0.35rem;
  min-height: 2.75rem;
  color: var(--site-subtle);
  font-weight: 550;
  text-decoration: none;
}

.site-footer__link:hover {
  text-decoration: underline;
}
</style>
