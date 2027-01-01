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
          background: '#070C29', surface: '#101A45', 'surface-bright': '#17235A',
          'on-background': '#EFE7DA', 'on-surface': '#EFE7DA', // --text-0 in styles/tokens.css
          primary: '#FF9E0D', secondary: '#8FA6FF', accent: '#FF9E0D', 'on-primary': '#1C0F00',
          warning: '#FFBE4D', error: '#F0676B', info: '#8FA6FF', success: '#54C98C',
          'on-error': '#070C29', 'on-info': '#070C29', 'on-success': '#070C29', // toasts, >= 4.5:1
        },
      },
      hivememLight: {
        dark: false,
        colors: {
          background: '#EFE7DA', surface: '#FFFFFF', 'surface-bright': '#F3ECE0',
          'on-background': '#070C29', 'on-surface': '#070C29',
          primary: '#E07F00', secondary: '#2C44B8', accent: '#E07F00', 'on-primary': '#1C0F00',
          warning: '#E07F00', error: '#B3261E', info: '#2C44B8', success: '#1B6B43',
          'on-error': '#FFFFFF', 'on-info': '#FFFFFF', 'on-success': '#FFFFFF',
        },
      },
    },
  },
  defaults: {
    // 'pill', 'xl': the shapes of --pill and --radius in styles/tokens.css
    VBtn: { rounded: 'pill' },
    VCard: { rounded: 'xl' },
    VSnackbar: { rounded: 'xl' },
  },
})
