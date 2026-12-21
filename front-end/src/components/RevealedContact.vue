<script setup lang="ts">
const props = defineProps<{ contact: string }>()

const link = computed(() => {
  const email = /^Email: ([\w.+-]+@[\w.-]+\.[a-z]{2,})(?: \((.*)\))?$/i.exec(props.contact)
  if (email)
    return { href: `mailto:${email[1]}`, value: email[1], note: email[2] }

  const phone = /^Phone: (\+?[\d (.)-]*\d)(?: \((.*)\))?$/.exec(props.contact)
  if (phone?.[1])
    return { href: `tel:${phone[1].replace(/[^\d+]/g, '')}`, value: phone[1], note: phone[2] }

  return null
})
</script>

<template>
  <span class="contact">
    <template v-if="link">
      <a :href="link.href">{{ link.value }}</a>
      <span v-if="link.note">{{ link.note }}</span>
    </template>
    <template v-else>{{ contact }}</template>
  </span>
</template>

<style scoped>
.contact {
  display: grid;
  gap: 0.25rem;
  overflow-wrap: anywhere;
  font-size: var(--text-sm);
}

.contact a {
  color: inherit;
  text-decoration: underline;
  font-weight: 650;
}
</style>
