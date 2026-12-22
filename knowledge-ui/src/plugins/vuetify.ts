import 'vuetify/styles'
import '@mdi/font/css/materialdesignicons.css'
import { createVuetify } from 'vuetify'
import { createVueI18nAdapter } from 'vuetify/locale/adapters/vue-i18n'
import { useI18n } from 'vue-i18n'
import { i18n } from '../i18n'

export const vuetify = createVuetify({
  locale: {
    // `i18n as any`: Vuetify's adapter is typed as I18n<any, …, string, …>, which
    // our typed createI18n instance (narrowed 'de'|'en' locale + message shapes) does
    // not satisfy. `vue-tsc -b` (the `npm run build` gate) fails on this without the
    // cast; runtime is unaffected. Known vue-i18n + Vuetify-adapter typing friction.
    adapter: createVueI18nAdapter({ i18n: i18n as any, useI18n })
  },
  theme: {
    defaultTheme: 'hivememDark',
    themes: {
      hivememDark: {
        dark: true,
        colors: {
          background: '#090B10', surface: '#12161F', 'surface-bright': '#181D29',
          'on-background': '#ECEAE3', 'on-surface': '#ECEAE3', // --text-0 in styles/tokens.css
          primary: '#F4B740', secondary: '#46D6E0', accent: '#F4B740',
          warning: '#F4B740', error: '#F0676B', info: '#46D6E0', success: '#54C98C',
          'on-error': '#090B10', 'on-info': '#090B10', 'on-success': '#090B10', // toasts, >= 4.5:1
        },
      },
      hivememLight: {
        dark: false,
        colors: {
          background: '#EFEAE0', surface: '#FFFFFF', 'surface-bright': '#F3EEE3',
          'on-background': '#211D16', 'on-surface': '#211D16',
          primary: '#C98A1E', secondary: '#1F97A1', accent: '#C98A1E',
          warning: '#C98A1E', error: '#B3261E', info: '#0E6670', success: '#1B6B43', // --danger-text, --cyber-text, --good-text
          'on-error': '#FFFFFF', 'on-info': '#FFFFFF', 'on-success': '#FFFFFF',
        },
      },
    },
  },
  defaults: {
    VBtn: { rounded: 'lg' },
    VCard: { rounded: 'lg' },
  },
})
