// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {expect,it,vi} from 'vitest';

it('dispatches rulesSet only through an advertised LemmaLife promise method',async () => {
  const request = {changes:[{target:'https://example.invalid',actionClass:'read',decision:'allow',scope:'all'}]} as const;
  const result = {ok:false,error:'authentication_failed'};
  const nativePromise = vi.fn(async () => result);
  const headers = [
    {name:'LemmaNative',methods:[{name:'notificationStatus',rtype:'promise'},{name:'rulesSet',rtype:'promise'}]},
  ];
  vi.stubGlobal('androidBridge',{postMessage:vi.fn()});
  vi.stubGlobal('Capacitor',{
    getPlatform:() => 'android',isNativePlatform:() => true,PluginHeaders:headers,nativePromise,Plugins:{},
  });
  try {
    const {platformPort} = await import('../../../src/platform/port');
    expect(platformPort.discover().methods).not.toContain('rulesSet');
    const life = {name:'LemmaLife',methods:[{name:'rulesSet',rtype:'promise'}]};
    headers.push(life);
    expect(platformPort.discover().methods).toContain('rulesSet');
    const native = await platformPort.native();
    expect(await native.rulesSet({changes:[...request.changes]})).toEqual(result);
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife','rulesSet',request);
    headers.push(life);
    await expect(native.rulesSet({changes:[...request.changes]})).rejects.toMatchObject({code:'UNIMPLEMENTED'});
    expect(nativePromise).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('discovers and uses A16 through the LemmaLife header alone', async () => {
  const nativePromise = vi.fn().mockResolvedValueOnce({ok:true}).mockResolvedValueOnce({authenticated:true});
  vi.stubGlobal('androidBridge',{postMessage:vi.fn()});
  vi.stubGlobal('Capacitor',{
    getPlatform:() => 'android',isNativePlatform:() => true,nativePromise,Plugins:{},
    PluginHeaders:[{name:'LemmaLife',methods:[
      {name:'setSecureWindow',rtype:'promise'},{name:'confirmAppLock',rtype:'promise'},
    ]}],
  });
  try {
    const {platformPort} = await import('../../../src/platform/port');
    expect(platformPort.discover().methods).toEqual(['setSecureWindow','confirmAppLock']);
    const native = await platformPort.native();
    expect(await native.setSecureWindow({enabled:true})).toEqual({ok:true});
    expect(await native.confirmAppLock()).toEqual({authenticated:true});
    expect(nativePromise.mock.calls).toEqual([
      ['LemmaLife','setSecureWindow',{enabled:true}],['LemmaLife','confirmAppLock',{}],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
