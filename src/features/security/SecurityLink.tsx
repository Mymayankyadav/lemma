import type {ReactNode} from 'react';
import {ChevronRight} from 'lucide-react';
import {Link} from 'react-router';
import {ListRow} from '../../ui/v8/ListRow';

export function SecurityLink({to, title, status, icon, settingId}: {
  to: string; title: string; status?: ReactNode; icon?: ReactNode; settingId?: string;
}) {
  return <Link className="v8-security-link" to={to} data-setting-id={settingId}>
    <ListRow title={title} subtitle={status} leading={icon} value={<ChevronRight aria-hidden="true"/>}/>
  </Link>;
}
