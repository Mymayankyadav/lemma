import {describe,expect,it} from 'vitest'
import {FLAG_DEFAULTS,resolveFlags,isFlagOn,resolveEffectiveShell,currentEffectiveShell} from '../../src/flags'
import {setShellRoot} from '../../src/app/shellRoot'

describe('feature flags',()=>{
 it('OS-L109 keeps the new look off by default, on in Beta, and honors a permitted disable',()=>{
  expect(FLAG_DEFAULTS.lineLook).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=lineLook'}).lineLook).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true,search:'?flags=-lineLook'}).lineLook).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-lineLook'}).lineLook).toBe(false)
 })
 it('OS-L103 defaults Money view proposals off except in beta and respects a disable',()=>{
  expect(FLAG_DEFAULTS.moneyWidgetProposals).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true}).moneyWidgetProposals).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-moneyWidgetProposals'}).moneyWidgetProposals).toBe(false)
 })
 it('OS-L94 enables file intake for beta and honors an explicit disable',()=>{
  expect(FLAG_DEFAULTS.fileIntake).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true}).fileIntake).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-fileIntake'}).fileIntake).toBe(false)
 })
 it('OS-L85 enables the local action bar only for beta or permitted overrides',()=>{
  expect(FLAG_DEFAULTS.actionBar).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=actionBar'}).actionBar).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true}).actionBar).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-actionBar'}).actionBar).toBe(false)
 })
 it('OS-L50 keeps v8Look off in production, on in Beta, and honors permitted overrides',()=>{
  expect(FLAG_DEFAULTS.v8Look).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=v8Look',envFlags:'v8Look'}).v8Look).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true,search:'?flags=-v8Look'}).v8Look).toBe(true)
  expect(resolveFlags({allowOverrides:true,search:'?flags=v8Look'}).v8Look).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-v8Look'}).v8Look).toBe(false)
  expect(resolveFlags({allowOverrides:true,envFlags:'v8Look',search:'?flags=-v8Look'}).v8Look).toBe(false)
 })
 it('enables Build features for Beta devices and preserves explicit test overrides',()=>{
  const beta={workflows:true,workflowHosts:true,habitGoals:true,customViews:true,tutorWidgets:true,money:true,moneyWorkspace:true,moneyTerms:true,moneyEvidence:true,actionBarAgents:true,moneySupplies:true,moneyInvest:true,moneyChat:true,moneyAdvanced:true,moneyExecute:true,universalSearch:true,actionBar:true,fileIntake:true,moneyWidgetProposals:true}
  expect(resolveFlags({allowOverrides:false,betaTesting:true,search:'?flags=-moneyExecute'}))
   .toEqual({...FLAG_DEFAULTS,...beta,driveTasks:true,aiInbox:true,v8Look:true,v12Look:true,lineLook:true,captureMenu:true,oauthConsent:true,reader:true,researchRuns:true,browserLinks:true,miniBrowser:true,phoneDataEntry:true,popOut:true,life:true,lifeCapture:true,osNav:true,lifeBriefing:true})
  for(const name of Object.keys(beta))expect(FLAG_DEFAULTS[name as keyof typeof beta],name).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-moneyExecute'}).moneyExecute).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-moneyWorkspace'}).moneyWorkspace).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-moneyTerms'}).moneyTerms).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-moneyEvidence'}).moneyEvidence).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-actionBarAgents'}).actionBarAgents).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-customViews'}).customViews).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-tutorWidgets'}).tutorWidgets).toBe(false)
  expect(FLAG_DEFAULTS.captureMenu).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-habitGoals'}).habitGoals).toBe(false)
  expect(FLAG_DEFAULTS.driveTasks).toBe(false)
  expect(FLAG_DEFAULTS.osNav).toBe(false)
  expect(FLAG_DEFAULTS.lifeBriefing).toBe(false)
  expect(FLAG_DEFAULTS.v12Look).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-v12Look'}).v12Look).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-captureMenu'}).captureMenu).toBe(false)
  expect(FLAG_DEFAULTS.oauthConsent).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-oauthConsent'}).oauthConsent).toBe(false)
  expect(FLAG_DEFAULTS.reader).toBe(false)
  expect(FLAG_DEFAULTS.universalSearch).toBe(false)
  expect(resolveFlags({allowOverrides:false}).universalSearch).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-universalSearch'}).universalSearch).toBe(false)
  expect(resolveFlags({allowOverrides:true,search:'?flags=universalSearch'}).universalSearch).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-reader'}).reader).toBe(false)
  expect(FLAG_DEFAULTS.browserLinks).toBe(false)
  expect(FLAG_DEFAULTS.popOut).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-popOut'}).popOut).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-browserLinks'}).browserLinks).toBe(false)
  expect(FLAG_DEFAULTS.miniBrowser).toBe(false)
  expect(FLAG_DEFAULTS.phoneDataEntry).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-phoneDataEntry'}).phoneDataEntry).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-miniBrowser'}).miniBrowser).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=money'}).money).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-money'}).money).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-life,-lifeCapture,-osNav,-lifeBriefing'}))
   .toMatchObject({life:false,lifeCapture:false,osNav:false,lifeBriefing:false})
 })
 it('the shells and reviewed feature defaults are on; unreleased flags are off',()=>{
  const {v6Shell,v7Shell,v7Ruler,v7Qed,v7Spread,v7Scratch,v7Paper,v7DeskClock,v7Week,atlasV3,
    atlasAgendaV1,padLocal,uiRepairV1,tutorThreads,tutorScratch,tutorKeyInk,examMode,...rest}=FLAG_DEFAULTS
  expect(v6Shell).toBe(true)
  expect(v7Shell).toBe(true)
  expect([v7Ruler,v7Qed,v7Spread,v7Scratch,v7Paper,v7DeskClock,v7Week].every(Boolean)).toBe(true)
  expect(atlasV3).toBe(true)   // released at the Owner's Atlas v3 activation (N182)
  expect([atlasAgendaV1,padLocal,uiRepairV1,tutorThreads]).toEqual([true,true,true,true])
  expect(resolveFlags({allowOverrides:true,search:'?flags=-tutorThreads'}).tutorThreads).toBe(false)
  expect(tutorScratch).toBe(true)   // the Owner's N223: the rich answer, the pencil's scratch pad and image attachments
  expect(resolveFlags({allowOverrides:true,search:'?flags=-tutorScratch'}).tutorScratch).toBe(false)
  expect(tutorKeyInk).toBe(true)   // the Owner's N249: one symbol drawn over the tutor's keys
  expect(resolveFlags({allowOverrides:true,search:'?flags=-tutorKeyInk'}).tutorKeyInk).toBe(false)
  expect(examMode).toBe(true)   // the Owner's N251: exam preparation on a Path
  expect(Object.values(rest).every(v=>v===false)).toBe(true)
  expect(resolveFlags({allowOverrides:true})).toEqual(FLAG_DEFAULTS)
 })
 it('androidShell is off by default and cannot be enabled in production',()=>{
  expect(FLAG_DEFAULTS.androidShell).toBe(false)
  expect(resolveFlags({allowOverrides:true,search:'?flags=androidShell'}).androidShell).toBe(true)
  expect(resolveFlags({allowOverrides:false,search:'?flags=androidShell',envFlags:'androidShell'}).androidShell).toBe(false)
 })
 it('OS-F11 enables the Inbox in Beta and keeps the production default off',()=>{
  expect(FLAG_DEFAULTS.aiInbox).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=aiInbox',envFlags:'aiInbox'}).aiInbox).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true,search:'?flags=-aiInbox'}).aiInbox).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-aiInbox'}).aiInbox).toBe(false)
  expect(resolveFlags({allowOverrides:true,search:'?flags=aiInbox'}).aiInbox).toBe(true)
 })
 it('OS-L68 only enables workflows for Beta or a permitted override',()=>{
  expect(FLAG_DEFAULTS.workflows).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=workflows',envFlags:'workflows'}).workflows).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true,search:'?flags=-workflows'}).workflows).toBe(true)
  expect(resolveFlags({allowOverrides:true,search:'?flags=workflows'}).workflows).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-workflows'}).workflows).toBe(false)
 })
 it('OS-L71 enables host settings for Beta and keeps production overrides disabled',()=>{
  expect(FLAG_DEFAULTS.workflowHosts).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=workflowHosts'}).workflowHosts).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true}).workflowHosts).toBe(true)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-workflowHosts'}).workflowHosts).toBe(false)
 })
 it('enables OS-L47 in Beta and requires a permitted override outside Beta',()=>{
  expect(FLAG_DEFAULTS.researchRuns).toBe(false)
  expect(resolveFlags({allowOverrides:false,betaTesting:true}).researchRuns).toBe(true)
  expect(resolveFlags({allowOverrides:true,search:'?flags=researchRuns'}).researchRuns).toBe(true)
  expect(resolveFlags({allowOverrides:false,search:'?flags=researchRuns'}).researchRuns).toBe(false)
  expect(resolveFlags({allowOverrides:true,betaTesting:true,search:'?flags=-researchRuns'}).researchRuns).toBe(false)
 })
 it('exam prep is on by default; only a permitted override turns it off',()=>{
  expect(FLAG_DEFAULTS.examMode).toBe(true)
  expect(resolveFlags({allowOverrides:true,search:'?flags=-examMode'}).examMode).toBe(false)
  expect(resolveFlags({allowOverrides:true,envFlags:'-examMode'}).examMode).toBe(false)
  expect(resolveFlags({allowOverrides:false,search:'?flags=-examMode',envFlags:'-examMode'}).examMode).toBe(true)
 })
 it('notificationsPush is off by default and only enabled through permitted overrides',()=>{
  expect(FLAG_DEFAULTS.notificationsPush).toBe(false)
  expect(resolveFlags({allowOverrides:true,search:'?flags=notificationsPush'}).notificationsPush).toBe(true)
  expect(resolveFlags({allowOverrides:false,search:'?flags=notificationsPush'}).notificationsPush).toBe(false)
 })
 it('v6Shell is on by default; only development/test overrides can turn it off',()=>{
  expect(FLAG_DEFAULTS.v6Shell).toBe(true)
  expect(resolveFlags({allowOverrides:true}).v6Shell).toBe(true)
  expect(resolveFlags({allowOverrides:true,search:'?flags=-v6Shell'}).v6Shell).toBe(false)
  expect(resolveFlags({allowOverrides:true,envFlags:'-v6Shell'}).v6Shell).toBe(false)
  // The URL wins over the build-time env, so a legacy e2e build can still opt a page back in.
  expect(resolveFlags({allowOverrides:true,envFlags:'-v6Shell',search:'?flags=v6Shell'}).v6Shell).toBe(true)
  // Production never honours an override in either direction: rolling back is a reviewed default change.
  expect(resolveFlags({allowOverrides:false,search:'?flags=-v6Shell',envFlags:'-v6Shell'}).v6Shell).toBe(true)
 })
 it('a leading - turns a known flag off and is ignored for unknown names',()=>{
  expect(resolveFlags({allowOverrides:true,search:'?flags=-ciSelfTest,-nope'})).toEqual(FLAG_DEFAULTS)
  expect(resolveFlags({allowOverrides:true,search:'?flags=ciSelfTest,-ciSelfTest'}).ciSelfTest).toBe(false)
 })
 it('?flags=a,b and the env variable turn known flags on when overrides are allowed',()=>{
  expect(resolveFlags({allowOverrides:true,search:'?demo=1&flags=ciSelfTest'}).ciSelfTest).toBe(true)
  expect(resolveFlags({allowOverrides:true,envFlags:' ciSelfTest , nope'}).ciSelfTest).toBe(true)
 })
 it('ignores unknown names and never enables anything in production',()=>{
  expect(resolveFlags({allowOverrides:true,search:'?flags=doesNotExist'})).toEqual(FLAG_DEFAULTS)
  expect(resolveFlags({allowOverrides:false,search:'?flags=ciSelfTest',envFlags:'ciSelfTest'})).toEqual(FLAG_DEFAULTS)
 })
 it('isFlagOn reads the live environment (test mode allows overrides, no query -> off)',()=>{
  expect(isFlagOn('ciSelfTest')).toBe(false)
 })
 it('selects v7 before v6 before legacy without changing raw flag values',()=>{
  for (const [v7Shell,v6Shell,shell] of [[true,true,'v7'],[true,false,'v7'],[false,true,'v6'],[false,false,'legacy']] as const) {
   const flags=resolveFlags({allowOverrides:true,envFlags:`${v7Shell?'':'-'}v7Shell,${v6Shell?'':'-'}v6Shell`})
   expect(resolveEffectiveShell(flags)).toBe(shell)
   expect(flags.v6Shell).toBe(v6Shell)
   expect(flags.v7Shell).toBe(v7Shell)
  }
  expect(resolveFlags({allowOverrides:true,envFlags:'-v6Shell,-v7Shell',search:'?flags=v6Shell,v7Shell'})).toMatchObject({v6Shell:true,v7Shell:true})
  // Production never honours an override in either direction; v7Shell is on by default since the v7 release.
  expect(resolveFlags({allowOverrides:false,envFlags:'-v7Shell',search:'?flags=-v7Shell'}).v7Shell).toBe(true)
  expect(currentEffectiveShell()).toBe('v6')
 })
 it('sets mutually exclusive root attributes including for portal descendants',()=>{
  const root=document.createElement('html'),body=document.createElement('body'),portal=document.createElement('div')
  root.append(body); body.append(portal)
  setShellRoot('v6',root)
  expect(portal.closest('[data-v6]')).toBe(root)
  expect(root.hasAttribute('data-v7')).toBe(false)
  setShellRoot('v7',root)
  expect(portal.closest('[data-v7]')).toBe(root)
  expect(root.hasAttribute('data-v6')).toBe(false)
  setShellRoot('legacy',root)
  expect(root.hasAttribute('data-v6')).toBe(false)
  expect(root.hasAttribute('data-v7')).toBe(false)
 })
 it('allows test URL overrides to supersede the test environment',()=>{
  const original=window.location.href
  try {
   window.history.replaceState({},'', '/?flags=v7Shell')
   expect(isFlagOn('v7Shell')).toBe(true)
   expect(currentEffectiveShell()).toBe('v7')
   window.history.replaceState({},'', '/?flags=-v6Shell,-v7Shell')
   expect(currentEffectiveShell()).toBe('legacy')
   window.history.replaceState({},'', '/?flags=v6Shell')
   expect(currentEffectiveShell()).toBe('v6')
  } finally {window.history.replaceState({},'',original)}
 })
})
