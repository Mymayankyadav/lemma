import './consent.css'

export function launchConsent(root: HTMLElement, enabled: boolean) {
  const status = root.querySelector('p')!
  if (window.self !== window.top) {
    status.textContent = 'Open this authorization request in its own tab.'
  } else if (enabled) {
    void import('./mount').then(({mountConsent}) => mountConsent(root)).catch(() => {
      status.textContent = "Couldn’t load this authorization request. Reload the page to retry."
    })
  } else {
    status.textContent = 'OAuth consent is unavailable on this device.'
  }
}
