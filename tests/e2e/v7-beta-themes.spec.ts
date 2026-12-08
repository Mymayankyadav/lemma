import {expect,test} from '@playwright/test';
import {colourThemes} from '../../src/styles/colourThemes';
import {setBetaTesting} from './helpers/beta';
import {NOW} from './v7-scenes';

const route=(path:string)=>'/lemma/?demo=1&flags=v7Shell,v6Shell,-v8Look#'+path;
test.use({reducedMotion:'reduce',timezoneId:'Asia/Kolkata'});
test.beforeEach(async({page})=>{await page.clock.setFixedTime(NOW);});

test('the existing Settings switch turns the complete preview on and off without UI flags',async({page})=>{
 await setBetaTesting(page,false);
 await page.goto(route('/settings?section=advanced'));
 const beta=page.getByRole('switch',{name:'Beta testing',exact:true});
 await expect(beta).not.toBeChecked();
 await beta.click();
 await expect(beta).toBeChecked();
 await expect(page.locator('html')).toHaveAttribute('data-v7-beta','');
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Today',exact:true}).click();
 await expect(page.getByRole('region',{name:'Your next step'})).toBeVisible();
 await expect(page.locator('.v7-loop-ribbon')).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem('lemma.v7.beta-testing'))).toBe('1');
 // Navigate in-app so the initial fixture does not replace the user's saved switch.
 await page.getByRole('link',{name:'Settings',exact:true}).click();
 await page.getByRole('link',{name:/Advanced/}).click();
 await beta.click();
 await expect(page.locator('html')).not.toHaveAttribute('data-v7-beta');
 expect(await page.evaluate(()=>localStorage.getItem('lemma.v7.beta-testing'))).toBe('0');
});

test('every colour theme, OLED included, switches, keeps readable semantic roles and survives reload',async({page})=>{
 await setBetaTesting(page);
 await page.goto(route('/settings?section=appearance'));
 const choices=page.getByRole('radiogroup',{name:'Colour theme',exact:true});
 await expect(choices.getByRole('radio')).toHaveCount(colourThemes.length);
 expect(colourThemes.length).toBe(6);
 for(const theme of colourThemes){
  const choice=choices.getByRole('radio',{name:theme.name,exact:true});
  await choice.click();
  await expect(choice).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-colour-theme',theme.id);
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme.mode==='day'?'graph':'graph-night');
  expect(await page.locator('meta[name="theme-color"]').first().getAttribute('content')).toBe(theme.preview.page);
  const paint=await page.locator('html').evaluate(el=>{
   const css=getComputedStyle(el);
   return {accent:css.getPropertyValue('--v7-role-action-bg').trim().toUpperCase(),overflow:document.documentElement.scrollWidth>innerWidth};
  });
  expect(paint.accent).toBe(theme.preview.accent);
  expect(paint.overflow).toBe(false);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-colour-theme',theme.id);
  await expect(choice).toBeChecked();
 }
});

test('Auto follows the system within the selected colour family',async({page})=>{
 await page.goto(route('/settings?section=appearance'));
 const choices=page.getByRole('radiogroup',{name:'Colour theme',exact:true});
 await page.getByRole('radio',{name:'Catppuccin Latte Dark',exact:true}).click();
 await page.getByRole('radiogroup',{name:'Theme',exact:true}).getByRole('radio',{name:/^Auto/}).click();
 await page.emulateMedia({colorScheme:'light'});
 await expect(page.locator('html')).toHaveAttribute('data-colour-theme','catppuccin-latte');
 await expect(choices.getByRole('radio',{name:'Catppuccin Latte',exact:true})).toBeChecked();
 await expect(choices.getByRole('radio',{name:'Catppuccin Latte Dark',exact:true})).not.toBeChecked();
 await page.emulateMedia({colorScheme:'dark'});
 await expect(page.locator('html')).toHaveAttribute('data-colour-theme','catppuccin-latte-dark');
 await expect(choices.getByRole('radio',{name:'Catppuccin Latte Dark',exact:true})).toBeChecked();
 await expect(choices.getByRole('radio',{name:'Catppuccin Latte',exact:true})).not.toBeChecked();
 await page.reload();
 await expect(page.getByRole('radiogroup',{name:'Theme',exact:true}).getByRole('radio',{name:/^Auto/})).toBeChecked();
 await expect(page.locator('html')).toHaveAttribute('data-colour-theme','catppuccin-latte-dark');
});
