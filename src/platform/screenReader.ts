import {isNative} from './native';

/** Unknown includes a missing host method, malformed reply, and web. */
export async function screenReaderStatus():Promise<boolean|undefined>{
  if(!isNative())return;
  try{
    const {platformPort}=await import('./port');
    const report=await (await platformPort.native()).screenReaderStatus?.();
    if(typeof report?.enabled==='boolean')return report.enabled;
  }catch{
    // Older phone builds cannot report this. Keep manual navigation.
  }
}
