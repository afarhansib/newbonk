import type { JSX } from 'solid-js'

type WebProps = JSX.HTMLAttributes<HTMLElement> & Record<string, unknown>

declare module 'solid-js' {
  namespace JSX {
    interface IntrinsicElements {
      'md-filled-button': WebProps
      'md-filled-tonal-button': WebProps
      'md-text-button': WebProps
      'md-outlined-text-field': WebProps
      'md-icon-button': WebProps
      'md-filled-tonal-icon-button': WebProps
      'md-icon': WebProps
      'md-navigation-bar': WebProps
      'md-navigation-tab': WebProps
      'md-assist-chip': WebProps
      'md-suggestion-chip': WebProps
      'md-filled-card': WebProps
      'md-elevated-card': WebProps
      'md-linear-progress': WebProps
      'md-list': WebProps
      'md-list-item': WebProps
      'md-divider': WebProps
      'md-ripple': WebProps
      'md-dialog': WebProps
      'md-switch': WebProps
    }
  }
}
