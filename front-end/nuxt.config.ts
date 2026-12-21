import process from 'node:process'

import {
  appDescription,
  centralAnalyticsDomain,
  centralAnalyticsWebsiteId,
  dedicatedAnalyticsDomain,
  dedicatedAnalyticsWebsiteId,
} from './src/constants/index'

const isDev = process.env.NODE_ENV === 'development'
const analyticsDisabled = process.env.DISABLE_ANALYTICS === 'true'
const privateLinkScrubber = `(()=>{try{
const u=new URL(window.location.href);
const h=new URLSearchParams(u.hash.slice(1));
let changed=false;
let hash=u.hash;
const i=h.get("manageItem")||u.searchParams.get("manageItem");
const t=h.get("manageToken")||u.searchParams.get("manageToken");
if(i&&t){
  try{
    sessionStorage.setItem("np_sr_pending_management_claim",JSON.stringify({issuedAt:Date.now(),itemId:i,managementToken:t}));
    if(h.has("manageItem")||h.has("manageToken")){
      h.delete("manageItem");h.delete("manageToken");
      hash=h.toString()?"#"+h.toString():"";
    }
    u.searchParams.delete("manageItem");u.searchParams.delete("manageToken");
    changed=true;
  }catch{}
}
if(u.pathname==="/"||u.pathname==="/index.html"){
  if(u.searchParams.has("lat")||u.searchParams.has("lng")){
    u.searchParams.delete("lat");u.searchParams.delete("lng");changed=true;
  }
}
if(changed){
  history.replaceState(history.state,"",u.pathname+u.search+hash);
}
}catch{}})();`

export default defineNuxtConfig({
  modules: [
    '@vueuse/nuxt',
    '@unocss/nuxt',
    '@pinia/nuxt',
    '@nuxtjs/color-mode',

  ],

  devtools: {
    enabled: isDev && process.env.NUXT_DEVTOOLS_ENABLED !== 'false',
  },

  app: {
    head: {
      viewport: 'width=device-width,initial-scale=1',
      link: [
        { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: appDescription },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
        { name: 'theme-color', media: '(prefers-color-scheme: light)', content: '#faf8f3' },
        { name: 'theme-color', media: '(prefers-color-scheme: dark)', content: '#101a29' },
      ],
      script: [
        {
          innerHTML: privateLinkScrubber,
          tagPosition: 'bodyClose',
        },
        ...(isDev || analyticsDisabled
          ? []
          : [
            {
              'defer': true,
              'src': '/vendor/analytics/dedicated-script.js',
              'integrity': 'sha384-OtlpAaPAGbsps9PCG+6V4bw+yXs7LvYsI2LPzOVB1F1d8lHiMWzK+xiSMoAPPahp',
              'data-host-url': `https://${dedicatedAnalyticsDomain}`,
              'data-website-id': dedicatedAnalyticsWebsiteId,
            },
            {
              'defer': true,
              'src': '/vendor/analytics/central-script.js',
              'integrity': 'sha384-GCqIGuvWYg7O3NiELYWxOf/L6jh0MEUd1RXYXHaLbqZSLt7OY1ZAY8QSonb76YUk',
              'data-host-url': `https://${centralAnalyticsDomain}`,
              'data-website-id': centralAnalyticsWebsiteId,
            },
          ]),
      ],
    },
  },

  css: [
    '@fontsource-variable/inter',
    '@fontsource-variable/fraunces/standard.css',
    '~/assets/css/main.css',
  ],

  colorMode: {
    classSuffix: '',
    preference: 'system',
  },
  runtimeConfig: {
    public: {
      apiBaseUrl: process.env.NUXT_PUBLIC_API_BASE_URL || (isDev ? 'http://localhost:3006/api' : '/api'),
    },
  },

  srcDir: 'src',
  sourcemap: {
    client: false,
    server: false,
  },

  future: {
    compatibilityVersion: 4,
  },

  experimental: {
    payloadExtraction: 'client',
    renderJsonPayloads: true,
    serverAppConfig: false,
    typedPages: true,
  },

  compatibilityDate: '2024-08-14',

  nitro: {
    commands: {
      preview: 'serve {{ output.publicDir }}',
    },
    esbuild: {
      options: {
        target: 'esnext',
      },
    },
    prerender: {
      crawlLinks: false,
      routes: ['/', '/account', '/admin', '/help', '/service-directory', '/service-search', '/post', '/service-request', '/item-request', '/item-lending'],
      ignore: ['/hi'],
    },
  },
  vite: {
    build: {
      modulePreload: {
        polyfill: false,
      },
    },
  },
  hooks: {
    'pages:extend': (pages) => {
      const compatibilityPage = pages.find(page => page.name === 'post')

      if (compatibilityPage) {
        pages.push({
          file: compatibilityPage.file,
          name: 'posts-id',
          path: '/posts/:id',
        })
      }
    },
  },


})
