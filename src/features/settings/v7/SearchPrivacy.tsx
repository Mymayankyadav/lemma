import {useState} from 'react';
import {clearSearchHistory} from '../../search/history';
import {Button} from '../../../ui/v7/Controls';

/** OS-L44: clears only this owner's device-local search history. */
export function SearchPrivacy(){
 const [cleared,setCleared]=useState(false);
 return <section className="v7-settings-body" aria-label="Search privacy">
  <div className="v7-settings-card">
   <h2 className="v7-subhead">Search history</h2>
   <p className="v7-meta">Recent results, pins and frequently opened items are kept on this device.</p>
   <Button onClick={()=>{clearSearchHistory();setCleared(true);}}>Clear search history</Button>
   {cleared&&<p role="status">Search history cleared on this device.</p>}
  </div>
 </section>;
}
