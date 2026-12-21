<script setup lang="ts">
useSeoMeta({ title: 'Page not found' })
</script>

<template>
  <section class="container container--narrow">
    <header class="page-header">
      <h1>Page not found</h1>
    </header>
    <NuxtLink class="button button--primary" prefetch-on="interaction" to="/">
      Back to the board
    </NuxtLink>
  </section>
</template>
