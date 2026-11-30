import { expect, type BrowserContextOptions, type Page } from '@playwright/test';
import { applyInsets, deviceOptions, themeFor } from '../../../scripts/ui-audit/lib.mjs';
import { openScene } from '../../../scripts/ui-audit/scene.mjs';
import { baselineDevices as devices, schemes as colorSchemes, scenesFor as deviceScenes, visualDevices as screenshotDevices, visualScenesFor as screenshotScenes } from '../../../scripts/ui-audit/gate-scenes.mjs';

export type AuditDevice = 'phone-p' | 'ipad-p' | 'ipad-l' | 'desktop';
export type AuditScheme = 'light' | 'dark';
export const baselineDevices: readonly AuditDevice[] = devices;
export const schemes: readonly AuditScheme[] = colorSchemes;
/** The smaller screenshot report: core screens on a phone and an iPad in landscape. */
export const visualDevices: readonly AuditDevice[] = screenshotDevices as AuditDevice[];

type Scene = {
  id: string;
  hash: string;
  steps?: string[];
};

export function auditOptions(device: AuditDevice, colorScheme: AuditScheme): BrowserContextOptions {
  return deviceOptions(device, { motion: false, colorScheme });
}

export function scenesFor(device: AuditDevice): Scene[] {
  return deviceScenes(device);
}

export function visualScenesFor(device: AuditDevice): Scene[] {
  return screenshotScenes(device);
}

export async function visitAuditScene(
  page: Page, browser: string, baseURL: string, device: AuditDevice, colorScheme: AuditScheme, scene: Scene,
) {
  const url = new URL(baseURL);
  if (url.searchParams.has('flags')) throw new Error('UI gates require the shipped flag defaults');
  // Demo fixtures and their fonts are served by the preview. Never send external requests
  // from a gate, so live data or third-party fonts cannot affect the baseline.
  await page.route('**/*', route => {
    const request = route.request();
    const requestUrl = new URL(request.url());
    return requestUrl.origin === url.origin && ['GET', 'HEAD'].includes(request.method())
      ? route.continue()
      : route.abort();
  });
  if (browser === 'chromium') await applyInsets(page.context(), page, device);
  await openScene(page, scene, undefined, undefined, { baseURL, colorScheme });
  await expect(page.locator('html')).toHaveAttribute('data-theme', themeFor(colorScheme));
  await expect(page.locator('main.lemma-route-error')).toHaveCount(0);
  // Deep-linked sheets and route panels mount from lazy chunks after `main` is visible. Measure only once those
  // requests are done and finite entrance animations have finished, so a gate never reads a half-open layer.
  // Atlas cancels covered layout workers, which can leave Chromium's network-idle bookkeeping pending; wait for
  // its drawn sky instead and bound the idle wait.
  if (scene.hash.startsWith('/atlas') && !scene.hash.includes('view=list')) {
    await page.locator('.v7-atlas-sky[data-drawn-extent]').first().waitFor({ timeout: 15_000 });
  }
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  // Lazy panels (for example Today's side Day grid) show a "Loading…" status or a loading surface until they mount.
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="status"],[data-loading-surface]')].some(node =>
    node.checkVisibility() && (node.hasAttribute('data-loading-surface') || /^Loading\b/.test(node.textContent?.trim() ?? ''))),
  undefined, { timeout: 15_000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = () => document.getAnimations().filter(animation =>
      animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity));
    await Promise.race([
      Promise.allSettled(finite().map(animation => animation.finished)),
      new Promise(resolve => setTimeout(resolve, 2000)),
    ]);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}
