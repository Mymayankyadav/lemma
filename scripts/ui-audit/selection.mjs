import {scenes} from './catalog.mjs';

// Start with the first ready scene at each address. Keep the creation and search drawers
// even when they share Today’s address. Loader, error and alternative fixture states
// remain available by ID or group in the full catalogue.
export function coreScenes(catalogue=scenes){
 const addresses=new Set();
 const core=[];
 for(const scene of catalogue){
  if(scene.loading||scene.demo||scene.account||scene.native||scene.chunkError)continue;
  const firstAtAddress=!addresses.has(scene.hash);
  addresses.add(scene.hash);
  if(firstAtAddress||scene.group==='Capture & drawers')core.push(scene);
 }
 return core;
}

export function selectScenes(filters,catalogue=scenes){
 if(!filters.length||filters.includes('all'))return catalogue;
 const core=new Set(filters.includes('core')?coreScenes(catalogue):[]);
 const named=new Set(filters.filter(filter=>filter!=='core'));
 for(const filter of named){
  if(!catalogue.some(scene=>scene.id===filter||scene.group===filter)){
   throw new Error('Unknown audit scene or group '+filter);
  }
 }
 return catalogue.filter(scene=>core.has(scene)||named.has(scene.id)||named.has(scene.group));
}
