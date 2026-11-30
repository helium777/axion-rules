import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'axion-rules',
    compatibilityDate: '2026-11-29',
    domains: ['rules.axionrs.dev'],
    assets: {
      notFoundHandling: 'none',
    },
  },
});
