import {createLazyModule,lazyFromModule} from './lazyModule';

export const v7ShellChunk=createLazyModule(()=>import('./v7/V7Shell'));
export const V7Shell=lazyFromModule(v7ShellChunk.read);
