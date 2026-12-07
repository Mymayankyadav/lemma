// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {expect,it,vi} from 'vitest';

it('reads the fixed A9 browserSessions result only through the LemmaLife bridge', async () => {
  const result = {ok:true,sessions:[{id:'browser-session',kind:'drive',state:'paused',task:'Read the sample',
    client:'Fixture connector',endsAt:'2026-12-06T23:30:00.000Z'}]};
  const unavailable = {ok:false,error:'unsupported'};
  const nativePromise = vi.fn().mockResolvedValueOnce(result).mockResolvedValueOnce(unavailable)
    .mockResolvedValueOnce({ok:true,sessions:[{...result.sessions[0],state:'unknown'}]});
  const header = {name:'LemmaNative',methods:[{name:'browserSessions',rtype:'promise'}]};
  vi.stubGlobal('androidBridge',{postMessage:vi.fn()});
  vi.stubGlobal('Capacitor',{
    getPlatform:() => 'android',isNativePlatform:() => true,nativePromise,Plugins:{},PluginHeaders:[header],
  });
  try {
    const {platformPort: {life}} = await import('../../../src/platform/port');
    expect(life.supports('browserSessions')).toBe(false);
    await expect(life.browserSessions()).resolves.toEqual(unavailable);
    expect(nativePromise).not.toHaveBeenCalled();
    header.name = 'LemmaLife';
    expect(life.supports('browserSessions')).toBe(true);
    await expect(life.browserSessions()).resolves.toEqual(result);
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife','browserSessions',{});
    await expect(life.browserSessions()).resolves.toEqual(unavailable);
    await expect(life.browserSessions()).resolves.toEqual({ok:false,error:'unavailable'});
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reads the exact native rule target from the advertised LemmaLife rulesGet method', async () => {
  const result = {ok:true,rules:[{target:'example.invalid:8443',actionClass:'read',decision:'blocked',source:'site',signedHere:false}]};
  const nativePromise = vi.fn(async () => result);
  vi.stubGlobal('androidBridge',{postMessage:vi.fn()});
  vi.stubGlobal('Capacitor',{
    getPlatform:() => 'android',isNativePlatform:() => true,nativePromise,Plugins:{},
    PluginHeaders:[{name:'LemmaLife',methods:[{name:'rulesGet',rtype:'promise'}]}],
  });
  try {
    const {platformPort: {life}} = await import('../../../src/platform/port');
    expect(life.supports('rulesGet')).toBe(true);
    await expect(life.rulesGet()).resolves.toEqual(result);
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife','rulesGet',{});
  } finally {
    vi.unstubAllGlobals();
  }
});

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
    const {platformPort: {life}} = await import('../../../src/platform/port');
    expect(life.supports('rulesSet')).toBe(false);
    const lifeHeader = {name:'LemmaLife',methods:[{name:'rulesSet',rtype:'promise'}]};
    headers.push(lifeHeader);
    expect(life.supports('rulesSet')).toBe(true);
    expect(await life.rulesSet({changes:[...request.changes]})).toEqual(result);
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife','rulesSet',request);
    headers.push(lifeHeader);
    await expect(life.rulesSet({changes:[...request.changes]})).resolves.toEqual({ok:false,error:'unsupported'});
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
    const {platformPort: {life}} = await import('../../../src/platform/port');
    expect(life.supports('setSecureWindow')).toBe(true);
    expect(life.supports('confirmAppLock')).toBe(true);
    expect(await life.setSecureWindow({enabled:true})).toEqual({ok:true});
    expect(await life.confirmAppLock()).toEqual({authenticated:true});
    expect(nativePromise.mock.calls).toEqual([
      ['LemmaLife','setSecureWindow',{enabled:true}],['LemmaLife','confirmAppLock',{}],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
