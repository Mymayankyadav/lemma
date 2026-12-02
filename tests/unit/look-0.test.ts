import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {describe,expect,it} from 'vitest'
import {renderKotlin} from '../../scripts/tokens/kotlin.mjs'
import {scheduleColor} from '../../src/lib/schedule'

const css=readFileSync('src/styles/themes.css','utf8')
const palette=readFileSync('src/styles/palette.css','utf8')
function tokens(theme:'graph'|'graph-night'):Record<string,string>{
 const shared=palette.match(new RegExp('^.*?\\[data-v7\\]\\[data-theme="'+theme+'"\\] \\{([^}]*)\\}', 'm'))?.[1]
 const block=css.match(new RegExp('html:not\\(\\[data-v7\\]\\)\\[data-theme="'+theme+'"\\] \\{([\\s\\S]*?)\\n\\}'))?.[1]
 if(!shared||!block)throw new Error('Missing theme '+theme)
 const roles=Object.fromEntries([...(shared+block).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([,key,value])=>[key,value.trim()]))
 function resolve(key:string,seen=new Set<string>()):string{
  if(!roles[key]||seen.has(key))throw new Error('Unresolved '+theme+' token '+key)
  const alias=/^var\((--[\w-]+)\)$/.exec(roles[key])
  return alias?resolve(alias[1],seen.add(key)):roles[key]
 }
 return Object.fromEntries(Object.keys(roles).map(key=>[key,resolve(key)]))
}
function lab(hex:string):[number,number,number]{
 const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
 const [r,g,b]=c
 const xyz=[(.4124564*r+.3575761*g+.1804375*b)/.95047,
  (.2126729*r+.7151522*g+.072175*b),
  (.0193339*r+.119192*g+.9503041*b)/1.08883]
 const f=xyz.map(v=>v>.008856451679?v**(1/3):v/(3*(6/29)**2)+4/29)
 return [116*f[1]-16,500*(f[0]-f[1]),200*(f[1]-f[2])]
}
/** CIEDE2000 (kL=kC=kH=1), not the less strict CIE76 distance. */
function deltaE2000(h1:string,h2:string):number{
 const [l1,a1,b1]=lab(h1),[l2,a2,b2]=lab(h2),pi=Math.PI
 const c1=Math.hypot(a1,b1),c2=Math.hypot(a2,b2),c=(c1+c2)/2
 const g=.5*(1-Math.sqrt(c**7/(c**7+25**7)))
 const ap1=(1+g)*a1,ap2=(1+g)*a2
 const cp1=Math.hypot(ap1,b1),cp2=Math.hypot(ap2,b2)
 const hue=(a:number,b:number)=>((Math.atan2(b,a)*180/pi)%360+360)%360
 const hp1=hue(ap1,b1),hp2=hue(ap2,b2)
 const dh=cp1*cp2===0?0:hp2-hp1>180?hp2-hp1-360:hp2-hp1< -180?hp2-hp1+360:hp2-hp1
 const dl=l2-l1,dc=cp2-cp1,dH=2*Math.sqrt(cp1*cp2)*Math.sin(dh*pi/360)
 const lm=(l1+l2)/2,cm=(cp1+cp2)/2
 const hm=cp1*cp2===0?hp1+hp2:Math.abs(hp1-hp2)>180?(hp1+hp2+360)/2%360:(hp1+hp2)/2
 const cos=(d:number)=>Math.cos(d*pi/180)
 const t=1-.17*cos(hm-30)+.24*cos(2*hm)+.32*cos(3*hm+6)-.20*cos(4*hm-63)
 const dt=30*Math.exp(-(((hm-275)/25)**2))
 const rc=2*Math.sqrt(cm**7/(cm**7+25**7))
 const sl=1+.015*(lm-50)**2/Math.sqrt(20+(lm-50)**2),sc=1+.045*cm,sh=1+.015*cm*t
 const rt=-Math.sin(2*dt*pi/180)*rc
 const x=dl/sl,y=dc/sc,z=dH/sh
 return Math.sqrt(x*x+y*y+z*z+rt*y*z)
}
describe('LOOK-0 approved graph worlds',()=>{
 it('generates only day and night, with every role present',()=>{
  expect([...css.matchAll(/html:not\(\[data-v7\]\)\[data-theme="([^"]+)"\]/g)].map(x=>x[1])).toEqual(['graph','graph-night'])
  for(const theme of ['graph','graph-night'] as const){
   const t=tokens(theme)
   for(const key of ['--accent','--late','--danger','--early','--link','--paper','--paper-2','--hair','--edge','--ink','--ink-2','--ink-3','--ink-4'])expect(t[key],theme+' '+key).toBeTruthy()
   expect(t['--bad']).toBe(t['--danger'])
   expect(t['--warn']).toBe(t['--late'])
   expect(t['--good']).toBe(t['--early'])
   expect(t['--again']).toBe(t['--danger'])
   expect(t['--hard']).toBe(t['--late'])
   expect(t['--grade-good']).toBe(t['--early'])
   expect(t['--easy']).toBe(t['--info'])
   expect(t['--link']).toBe(t['--accent'])
  }
 })
 it('separates the accent, lateness and danger by CIEDE2000 >= 20',()=>{
  for(const theme of ['graph','graph-night'] as const){
   const t=tokens(theme),roles=['--accent','--late','--danger']
   for(let i=0;i<roles.length;i++)for(let j=i+1;j<roles.length;j++)
    expect(deltaE2000(t[roles[i]],t[roles[j]]),theme+' '+roles[i]+' / '+roles[j]).toBeGreaterThanOrEqual(20)
  }
 })
 it('maps schedule states to their v4 semantic colours, never red for late or on time',()=>{
  expect(scheduleColor).toEqual({
   early:'var(--early)',on_time:'var(--ink-2)',late:'var(--late)',
   future:'var(--ink-4)',unscheduled:'var(--hair)'
  })
 })
})

describe('OS-L3 Kotlin tokens', () => {
  const design = JSON.parse(readFileSync('src/ui/v7/design-tokens.json', 'utf8'))
  const output = renderKotlin(design)
  const themeIds = Object.keys(design.colourThemes)
  const aliases = {
    'trust.ai': 'status.info',
    'trust.ai-subtle': 'status.info-subtle',
    'trust.yours': 'action.bg',
    'trust.yours-subtle': 'selection.subtle',
    'trust.blocked': 'status.warning',
    'trust.blocked-subtle': 'status.warning-subtle',
    'trust.external-chrome': 'surface.sunken',
  }
  const kotlinName = (name: string) => name.replace(/[.-]([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())

  it('resolves trust aliases in every palette and contrast mode', () => {
    expect(design.$extensions['lemma.trustAliases']).toEqual(aliases)
    const getters = Object.fromEntries(
      [...output.matchAll(/^    val `([^`]+)`: Long get\(\) = `([^`]+)`$/gm)]
        .map(([, name, role]) => [name, role]),
    )
    expect(getters).toEqual(Object.fromEntries(
      Object.entries(aliases).map(([name, role]) => [kotlinName(name), kotlinName(role)]),
    ))

    const palettes = Object.fromEntries(
      [...output.matchAll(/^    val `([^`]+)` = (?:LemmaColors|`([^`]+)`\.copy)\(\n([\s\S]+?)^    \)$/gm)]
        .map(([, name, base, body]) => [name, {base, body}]),
    )
    expect(Object.keys(palettes)).toHaveLength(themeIds.length * 2)
    for (const id of themeIds) {
      const name = kotlinName(id)
      const normal = palettes[name]
      const high = palettes[name + 'HighContrast']
      expect(normal, id).toBeDefined()
      expect(high, `${id} high contrast`).toBeDefined()
      expect(normal.base, id).toBeUndefined()
      expect(high.base, id).toBe(name)

      const normalValues = Object.fromEntries(
        [...normal.body.matchAll(/`([^`]+)` = (0x[0-9A-F]{8})L,/g)]
          .map(([, role, value]) => [role, Number(value)]),
      )
      const highValues = {...normalValues}
      for (const [, role, from, target] of high.body.matchAll(/`([^`]+)` = `([^`]+)`\.`([^`]+)`,/g)) {
        expect(from, id).toBe(name)
        highValues[role] = normalValues[target]
      }

      const theme = design.colourThemes[id]
      const source = {...design.raw[theme.mode], ...theme.raw}
      for (const [alias, role] of Object.entries(aliases)) {
        const [red, green, blue, alpha = 255] = Buffer.from(source[role].$value.slice(1), 'hex')
        const expected = Buffer.from([alpha, red, green, blue]).readUInt32BE()
        const target = getters[kotlinName(alias)]
        expect(normalValues[target], `${id} ${alias}`).toBe(expected)
        expect(highValues[target], `${id} high contrast ${alias}`).toBe(expected)
      }
    }
  })

  it('exports custom tokens through the CLI to a new output directory', () => {
    const directory = mkdtempSync(join(tmpdir(), 'lemma-kotlin-cli-'))
    try {
      const source = 'custom tokens.json'
      const destination = join('nested output', 'LemmaTokens.kt')
      const custom = structuredClone(design)
      custom.raw.day['surface.page'].$value = '#12345678'
      custom.foundation.raw['type-lead'].$value = '1.03125rem'
      writeFileSync(join(directory, source), JSON.stringify(custom))

      const result = spawnSync(process.execPath, [resolve('scripts/tokens/kotlin.mjs'), source, destination], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 4_000,
        killSignal: 'SIGKILL',
      })
      expect(result.status, result.error?.message || result.stderr).toBe(0)
      const generated = readFileSync(join(directory, destination), 'utf8')
      expect(generated).toContain('        `surfacePage` = 0x78123456L,')
      expect(generated).toContain('        const val `lead` = 16.5f')
    } finally {
      rmSync(directory, {recursive: true, force: true})
    }
  })

  it('matches the generated Kotlin snapshot', () => {
    const declarations = output.split('\n').filter(line =>
      /^(package |data class |object )|^    (val `trust|val `[^`]+` = |object )/.test(line)
      || /^        const val `(?:numericLg|round|space1|space20)`/.test(line),
    )
    expect({declarations, sha256: createHash('sha256').update(output).digest('hex')}).toMatchSnapshot()
  })

  const compiler = process.env.LEMMA_KOTLINC || 'kotlinc'
  const run = (command: string, args: string[], timeout: number) =>
    spawnSync(command, args, {encoding: 'utf8', timeout, killSignal: 'SIGKILL'})
  // Bug #1935: kotlinc and java each start a JVM, which can take well over 8 s on a CI runner while the whole unit
  // suite runs in parallel. These limits only stop a hung process; what the test checks is unchanged.
  const limits = {start: 90_000, compile: 180_000, check: 60_000}
  const version = run(compiler, ['-version'], limits.start)

  it('still probes a compiler that takes longer than 8 seconds to start (bug #1935)', () => {
    const directory = mkdtempSync(join(tmpdir(), 'lemma-slow-kotlinc-'))
    try {
      const slow = join(directory, 'kotlinc')
      writeFileSync(slow, '#!/bin/sh\nsleep 9\necho "info: kotlinc-jvm (slow start)" >&2\n', {mode: 0o755})
      const result = run(slow, ['-version'], limits.start)
      expect(result.status, result.error?.message).toBe(0)
      expect(result.stderr).toContain('kotlinc-jvm')
    } finally {
      rmSync(directory, {recursive: true, force: true})
    }
  }, 30_000)
  const requiresCompiler = process.env.GITHUB_ACTIONS === 'true' || Boolean(process.env.LEMMA_KOTLINC)

  it.runIf(requiresCompiler || version.status === 0)('compiles and checks trust aliases on the JVM', () => {
    function expectSuccess(result: ReturnType<typeof run>) {
      expect(result.status, result.error?.message || result.stderr || result.stdout).toBe(0)
    }
    expectSuccess(version)
    const directory = mkdtempSync(join(tmpdir(), 'lemma-kotlin-tokens-'))
    try {
      const tokens = join(directory, 'LemmaTokens.kt')
      const check = join(directory, 'CheckTokens.kt')
      const jar = join(directory, 'lemma-tokens-check.jar')
      const palettes = themeIds.flatMap(id => [kotlinName(id), kotlinName(id) + 'HighContrast'])
      const paletteReferences = palettes.map(name => `LemmaTokens.\`${name}\``)
      const checkCount = Object.keys(aliases).length
      writeFileSync(tokens, output)
      writeFileSync(check, [
        'package io.github.mymayankyadav.lemma.tokens',
        'fun main() {',
        `    val palettes = listOf(${paletteReferences.join(', ')})`,
        '    for ((index, palette) in palettes.withIndex()) {',
        ...Object.entries(aliases).map(([alias, target]) =>
          `        check(palette.\`${kotlinName(alias)}\` == palette.\`${kotlinName(target)}\`) { "Palette $index: ${alias}" }`,
        ),
        '    }',
        '    println("Checked ${palettes.size} palettes with ' + checkCount + ' trust aliases each")',
        '}',
        '',
      ].join('\n'))
      expectSuccess(run(compiler, [tokens, check, '-include-runtime', '-d', jar], limits.compile))
      const checked = run('java', ['-jar', jar], limits.check)
      expectSuccess(checked)
      expect(checked.stdout.trim()).toBe(`Checked ${palettes.length} palettes with ${checkCount} trust aliases each`)
      console.info(`${(version.stdout + version.stderr).trim()}\n${checked.stdout.trim()}`)
    } finally {
      rmSync(directory, {recursive: true, force: true})
    }
  }, limits.compile + limits.check + 30_000)
})
