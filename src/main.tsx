import './styles/app.css'
// N252: the iPad's layout (html[data-ipad] only). Loaded with the app, not a route: Welcome and other pages outside the
// shell need it too.
import './app/v7/ipad.css'
import {setShellRoot} from './app/shellRoot'
import {isV7Route,v7Screen} from './app/v7Kit'
import {loadShellFonts} from './app/shellFonts'
import {markNativeApp} from './platform/native'
import {markAndroid,markIPad} from './platform/ipad'
import {bootReduceEffects} from './ui/v7/effects'
import {bootSurfaceBeta,SURFACE_BETA_CHANGED} from './app/surfaceBetaPreference'
import {installSheetDrag} from './ui/v7/sheetDrag'
import {isFlagOn} from './flags'
import {createLazyModule,runBoot} from './app/lazyModule'
import {v7ShellChunk} from './app/shellChunks'
import {warmInitialRoute} from './app/warmInitialRoute'
if(isV7Route())setShellRoot('v7')
bootReduceEffects()
bootSurfaceBeta()
// V20: every v7 bottom sheet can be dragged down to dismiss (one delegated listener).
installSheetDrag()
const nativeApp=markNativeApp()
loadShellFonts(isV7Route())
// N252: the iPad's header spacing applies before the first paint.
if(!nativeApp){markIPad();markAndroid()}
const root=document.getElementById('root')!
const app=createLazyModule(()=>import('./app/mount'))
warmInitialRoute()
// BUG2219: the first v7 screen also needs the shell chunk that warmInitialRoute started.
const bootScreen=v7Screen()
const bootShell=isFlagOn('v7Shell')&&bootScreen!==null&&!['pad','sign-in','welcome','kit'].includes(bootScreen)
void runBoot(app,({mountApp})=>{
 mountApp(root)
 // Start the owner-bound Money outbox after the app mounts, including on the web.
 const startMoneyOutbox=()=>{
  if(isFlagOn('money'))void import('./data/money/outbox').then(money=>{
   if(isFlagOn('money'))money.activateMoneyOutbox()
  }).catch(()=>undefined)
 }
 window.addEventListener(SURFACE_BETA_CHANGED,startMoneyOutbox)
 startMoneyOutbox()
 // N123: the Android app's system surfaces load only inside the app, after the first render.
 if(nativeApp)void import('./platform/start').then(platform=>platform.startNative()).catch(()=>undefined)
 return bootShell?v7ShellChunk.read():undefined
},()=>{
 document.querySelector('.lemma-splash')?.remove()
 const recovery=document.createElement('main')
 const heading=document.createElement('h1'),reload=document.createElement('button')
 heading.textContent='Couldn’t open Lemma'
 reload.textContent='Reload app'
 reload.addEventListener('click',()=>location.reload())
 recovery.append(heading,reload)
 root.replaceChildren(recovery)
})
