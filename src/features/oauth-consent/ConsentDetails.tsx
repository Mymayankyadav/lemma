import type {ReactNode} from 'react'
import './consent-details.css'

type Props = {
  canRead: ReactNode
  canPropose: ReactNode
  cannot: ReactNode
  expires: ReactNode
  revoke: ReactNode
  children?: ReactNode
}

export function ConsentDetails({canRead, canPropose, cannot, expires, revoke, children}: Props) {
  return <div className="consent-details">
    <dl>
      <div><dt>Can read</dt><dd>{canRead}</dd></div>
      <div><dt>Can propose</dt><dd>{canPropose}</dd></div>
      <div><dt>Cannot</dt><dd>{cannot}</dd></div>
      <div><dt>Expires</dt><dd>{expires}</dd></div>
      <div><dt>Revoke</dt><dd>{revoke}</dd></div>
    </dl>
    {children}
  </div>
}
