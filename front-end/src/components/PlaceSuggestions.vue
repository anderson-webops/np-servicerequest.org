<script setup lang="ts">
import { knownPlaces } from '~/utils/serviceDirectory'
</script>

<template>
  <datalist id="service-areas">
    <option v-for="area in knownPlaces" :key="area.id" :value="area.label" />
  </datalist>
</template>
