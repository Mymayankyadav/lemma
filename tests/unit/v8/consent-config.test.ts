import {execFileSync} from 'node:child_process';
import {afterEach,expect,it} from 'vitest';
import {setupV8ConsentAppearance} from '../../../src/styles/v8-consent';

afterEach(()=>{
 localStorage.clear();
 document.querySelectorAll('[id^="v8-consent-style-"]').forEach(node=>node.remove());
 for(const name of [...document.documentElement.attributes].map(attribute=>attribute.name)){
  if(name.startsWith('data-')||name==='style')document.documentElement.removeAttribute(name);
 }
});

it('loads the real Vite configuration when flags include the separate consent bootstrap',()=>{
 const output=execFileSync(process.execPath,['--input-type=module','-e',
  "import {loadConfigFromFile} from 'vite'; const config=await loadConfigFromFile({command:'build',mode:'production'}); if(!config)throw new Error('No Vite configuration'); process.stdout.write('config loaded');"
 ],{cwd:process.cwd(),encoding:'utf8',timeout:20000});
 expect(output).toContain('config loaded');
},25000);

it('shares the saved consent palette and ground while loading each stylesheet once',()=>{
 localStorage.setItem('lemma.ui',JSON.stringify({mode:'night'}));
 localStorage.setItem('lemma.v7.sky','stars');
 setupV8ConsentAppearance();
 setupV8ConsentAppearance();
 const root=document.documentElement;
 expect(root.hasAttribute('data-v8')).toBe(true);
 expect(root.hasAttribute('data-v8-screen')).toBe(true);
 expect(root.dataset.colourTheme).toBe('warm-graphite');
 expect(root.dataset.v8Ground).toBe('span-study');
 expect(root.hasAttribute('data-v8-muted')).toBe(true);
 expect(root.dataset.v7Paper).toBe('plain');
 expect(root.dataset.v7Sky).toBe('clear');
 const links=[...document.querySelectorAll<HTMLLinkElement>('link[id^="v8-consent-style-"][rel="stylesheet"]')];
 expect(links).toHaveLength(3);
 expect(links[2].href).toMatch(/v8-screens\.css$/);
});
