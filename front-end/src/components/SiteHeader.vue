<script setup lang="ts">
const route = useRoute()

const navLinks = [
  { label: 'Board', to: '/#live-board', match: (path: string) => path === '/' || path.startsWith('/post') },
  { label: 'Directory', to: '/service-directory', match: (path: string) => path.startsWith('/service-directory') || path.startsWith('/service-search') },
  { label: 'Help', to: '/help', match: (path: string) => path.startsWith('/help') },
  { label: 'Account', to: '/account', match: (path: string) => path.startsWith('/account') },
]
</script>

<template>
  <header class="site-header">
    <div class="site-header__inner">
      <a class="site-header__brand" href="https://northpointysa.com/">
        North Point YSA
      </a>

      <nav aria-label="Primary" class="site-header__nav">
        <NuxtLink
          v-for="link in navLinks"
          :key="link.to"
          :aria-current="link.match(route.path) ? 'page' : undefined"
          prefetch-on="interaction"
          :to="link.to"
        >
          {{ link.label }}
        </NuxtLink>
      </nav>

      <div class="site-header__actions">
        <NewPostMenu />
        <HeaderSearch />
      </div>
    </div>
  </header>
</template>

<style scoped>
.site-header {
  position: sticky;
  top: 0;
  z-index: 30;
  padding-top: var(--page-block-start);
  background: var(--site-header-bg);
  backdrop-filter: blur(18px);
  border-bottom: 1px solid var(--site-header-border);
}

.site-header__inner {
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-areas: 'brand nav actions';
  align-items: center;
  column-gap: 1rem;
  max-width: var(--content-max);
  margin-inline: auto;
  padding: 0.75rem var(--page-inline-end) 0.75rem var(--page-inline-start);
}

.site-header__brand {
  grid-area: brand;
  width: fit-content;
  color: var(--site-header-accent);
  font-family: var(--font-serif);
  font-size: clamp(1.3rem, 2.8vw, 1.65rem);
  font-weight: 650;
  letter-spacing: -0.025em;
  line-height: 1.2;
  text-decoration: none;
}

.site-header__brand:hover {
  text-decoration: underline;
  text-decoration-thickness: 1px;
}

.site-header__nav {
  grid-area: nav;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: clamp(0.9rem, 2.5vw, 1.65rem);
}

.site-header__nav a {
  display: grid;
  place-items: center;
  min-height: 2.75rem;
  border-block: 2px solid transparent;
  color: var(--site-header-ink);
  font-size: var(--text-sm);
  font-weight: 550;
  text-decoration: none;
}

.site-header__nav a:is(:hover, :focus-visible, [aria-current]) {
  color: var(--site-header-accent);
}

.site-header__nav a[aria-current] {
  border-bottom-color: currentColor;
}

.site-header__actions {
  grid-area: actions;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-right: -0.5rem;
}

.site-header__brand:focus-visible,
.site-header__nav a:focus-visible,
.site-header :deep(.header-search__trigger:focus-visible),
.site-header :deep(.new-post__trigger:focus-visible) {
  outline-color: var(--site-header-ink);
}

@media (max-width: 48rem) {
  .site-header__inner {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'brand actions'
      'nav nav';
    column-gap: 0.375rem;
    padding-block: 0.5rem 0;
  }

  .site-header__nav {
    justify-content: space-between;
    gap: 0.35rem;
    flex-wrap: wrap;
  }

  .site-header__brand {
    font-size: clamp(1.125rem, 5.9vw, 1.55rem);
  }
}

@media (max-height: 24rem) {
  .site-header {
    position: relative;
  }
}
</style>
