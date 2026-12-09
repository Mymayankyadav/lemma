import {useState} from 'react';
import {clearSearchHistory} from '../../search/history';
import {Button} from '../../../ui/v7/Controls';
import {SettingsGroup} from '../v8/SettingControls';

/** OS-L44: clears only this owner's device-local search history. */
export function SearchPrivacy({v8=false}:{v8?:boolean}={}){
 const [cleared,setCleared]=useState(false);
 const clear=()=>{clearSearchHistory();setCleared(true);};
 const description='Recent results, pins and frequently opened items are kept on this device.';
 const status=cleared&&<p role="status">Search history cleared on this device.</p>;
 if(v8)return <section className="v7-settings-body" aria-label="Search privacy">
  <SettingsGroup title="Search history" note={description}>
   <button type="button" className="v8-control v8-action-button" data-setting-id="clear-search-history" onClick={clear}>Clear search history</button>
   {status}
  </SettingsGroup>
 </section>;
 return <section className="v7-settings-body" aria-label="Search privacy">
  <div className="v7-settings-card">
   <h2 className="v7-subhead">Search history</h2>
   <p className="v7-meta">{description}</p>
   <Button onClick={clear}>Clear search history</Button>
   {status}
  </div>
 </section>;
}
