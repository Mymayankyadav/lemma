import {isNative} from './native';

export type DeviceVoice = {read:(text:string)=>Promise<void>;stop:()=>void};

export function localVoice(voices:readonly SpeechSynthesisVoice[]) {
  return voices.find(voice=>voice.localService===true&&/^en(?:[-_]|$)/i.test(voice.lang));
}

/** An unreported or remote voice is unavailable. Never fall back to a browser's default service. */
export async function deviceVoice():Promise<DeviceVoice|null> {
  try{
    if(isNative()){
      const {platformPort}=await import('./port');
      const app=await platformPort.native();
      if(!app.speakAvailable||!app.speak||!app.speakStop||!(await app.speakAvailable()).available)return null;
      return {
        read:text=>app.speak!({text:Array.from(text).slice(0,2000).join('')}),
        stop:()=>{void app.speakStop!().catch(()=>undefined);},
      };
    }
    if(typeof speechSynthesis==='undefined'||typeof SpeechSynthesisUtterance==='undefined')return null;
    const voice=localVoice(speechSynthesis.getVoices());
    if(!voice)return null;
    let current:SpeechSynthesisUtterance|undefined;
    return {
      read:text=>new Promise<void>((resolve,reject)=>{
        if(!speechSynthesis.getVoices().some(v=>v.voiceURI===voice.voiceURI&&v.localService===true)){
          reject(Error('The local voice is no longer available.'));return;
        }
        const line=new SpeechSynthesisUtterance(Array.from(text).slice(0,2000).join(''));
        current=line;
        line.voice=voice;line.lang=voice.lang;
        line.onend=line.onerror=()=>{if(current===line)current=undefined;resolve();};
        speechSynthesis.speak(line);
      }),
      stop:()=>{if(current){current=undefined;speechSynthesis.cancel();}},
    };
  } catch {return null;}
}
