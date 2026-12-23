import {createLazyModule,lazyFromModule} from './lazyModule';
import {lineOn} from '../ui/line/flag';

/** OS-L109: the frame of the new look. Asked for only when the look is on, together with the shell it stands in. */
export const lineFrameChunk=createLazyModule(()=>import('./line/Frame'));
export const v7ShellChunk=createLazyModule(async()=>{
 const [shell]=await Promise.all([import('./v7/V7Shell'),lineOn()?lineFrameChunk.read().catch(()=>undefined):undefined]);
 return shell;
});
export const V7Shell=lazyFromModule(v7ShellChunk.read);
