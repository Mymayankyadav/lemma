import {useSyncExternalStore} from 'react';
import {subscribeSurfaceBeta,surfaceBetaEnabled} from './surfaceBetaPreference';
export {bootSurfaceBeta,setSurfaceBeta,surfaceBetaEnabled,SURFACE_BETA_CHANGED,SURFACE_BETA_KEY} from './surfaceBetaPreference';

export function useSurfaceBeta() {
  return useSyncExternalStore(subscribeSurfaceBeta, surfaceBetaEnabled, () => false);
}

/** The existing Beta testing preference owns the complete UI preview and its motion. */
export function baseSurfaceMotionEnabled() {
  return surfaceBetaEnabled();
}

export function useBaseSurfaceMotion() {
  return useSurfaceBeta();
}
