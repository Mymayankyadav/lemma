import {createRoot} from 'react-dom/client'
import Page from './Page'

export function mountConsent(root: HTMLElement) {
  createRoot(root).render(<Page />)
}
