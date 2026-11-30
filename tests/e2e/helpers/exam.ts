import {expect,type Locator,type Page} from '@playwright/test'

export const examPath=(path:string)=>'/lemma/?demo=1&flags=v7Shell,v6Shell,examMode,-tutorScratch#'+path
export const examThread='/p/linear-algebra/tutor?exam=demo-exam-project-linear'
export const examTutor=(page:Page)=>page.getByRole('main',{name:'Exam tutor'})
export const examAnswer=(page:Page)=>examTutor(page).getByRole('textbox',{name:'Your answer',exact:true})

export async function setExamDate(page:Page,sheet:Locator,wall:string,dateLabel='Exam date',timeLabel='Start time'){
 const [date,time]=wall.split('T')
 await sheet.getByRole('button',{name:new RegExp('^'+dateLabel+':')}).click()
 const picker=page.getByRole('dialog',{name:'Choose a date',exact:true})
 const currentMonth=(await picker.locator('[data-day]').first().getAttribute('data-day'))!.slice(0,7)
 const wantedMonth=date.slice(0,7)
 if(wantedMonth!==currentMonth)await picker.getByRole('button',{name:wantedMonth>currentMonth?'Next month':'Previous month'}).click()
 await picker.locator(`[data-day="${date}"]`).click()
 await sheet.getByLabel(timeLabel,{exact:true}).fill(time)
}

export async function sendExamQuestion(page:Page,text:string){
 await examAnswer(page).fill(text)
 await examTutor(page).getByRole('button',{name:'Send',exact:true}).click()
 await expect(examTutor(page).getByRole('log',{name:'Conversation'})).toContainText(text)
}

export async function examActions(page:Page){
 await examTutor(page).getByRole('button',{name:'Session actions',exact:true}).click()
 return page.getByRole('dialog',{name:'Exam session',exact:true})
}

export async function importExamReply(page:Page,text:string){
 const menu=await examActions(page)
 await menu.getByRole('button',{name:'Connection',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Connection',exact:true})
 await dialog.getByLabel('Paste reply').fill(text)
 await dialog.getByRole('button',{name:'Preview import'}).click()
 await dialog.getByRole('button',{name:'Confirm import'}).click()
 await dialog.getByRole('button',{name:'Close',exact:true}).click()
 await expect(examTutor(page).getByRole('article',{name:'Imported reply'}).last()).toContainText(text.split('\n')[0])
}

export async function saveExamIdea(page:Page,target:string){
 await examTutor(page).getByRole('button',{name:'Save for later',exact:true}).last().click()
 const sheet=page.getByRole('dialog',{name:'Save for later',exact:true})
 await sheet.getByLabel('What should be retrievable?').fill(target)
 await sheet.getByRole('button',{name:'Save idea',exact:true}).click()
 await expect(examTutor(page).getByRole('link',{name:/Idea saved:/}).last()).toBeVisible()
}
