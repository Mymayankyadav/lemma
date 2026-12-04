/**
 * N123 · N4 voice capture: Android's own speech recogniser (the system dialog, so no microphone permission for Lemma).
 * The text goes through the Capture sheet's existing recogniser (dates, lengths, #path).
 */
import {useEffect, useState} from 'react';
import {isNative} from './native';

export function useNativeVoice(): {available: boolean; listen: () => Promise<string | null>} {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!isNative()) return;
    let live = true;
    void import('./port').then(async ({platformPort}) => {
      const result = await (await platformPort.native()).voiceAvailable();
      if (live) setAvailable(result.available);
    }).catch(() => undefined);
    return () => {live = false;};
  }, []);
  return {
    available,
    listen: async () => {
      const {platformPort} = await import('./port');
      const {text} = await (await platformPort.native()).voiceRecognise({prompt: 'Say what to add'});
      return text?.trim() || null;
    },
  };
}
