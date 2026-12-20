import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import FirstCardPanel from '../../../src/features/cards/v7/FirstCardPanel';

const fx=vi.hoisted(()=>({save:vi.fn(),library:vi.fn(),paths:[
 {id:'11111111-1111-4111-8111-111111111111',slug:'22222222-2222-4222-8222-222222222222',title:'Foundations',subject:{id:'math',name:'Maths'},status:'active'},
 {id:'22222222-2222-4222-8222-222222222222',slug:'foundations',title:'Foundations',subject:{id:'math',name:'Maths'},status:'active'},
]}));
vi.mock('../../../src/data/hooks',()=>({useProjects:()=>({data:fx.paths,isSuccess:true})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>'live',getDemoProfile:()=>null}));
vi.mock('../../../src/data/authBoundary',()=>({
 authOwner:()=>'synthetic-owner',authGeneration:()=>1,onAccountChange:()=>()=>{},
}));
vi.mock('@tanstack/react-query',()=>({
 useQuery:()=>{fx.library();return {isSuccess:true,isFetching:false,data:{rows:[],nextOffset:null}};},
 useQueryClient:()=>({invalidateQueries:vi.fn()}),
}));
vi.mock('../../../src/data',()=>({getApi:()=>({
 createFirstCard:fx.save,
 getCard:async()=>({note:{noteNo:1,noteId:'note',projectSlug:fx.save.mock.calls.at(-1)?.[0].path.slug,
  front:'Question',back:'Answer'},cards:[{cardId:'card'}]}),
}),getFirstCardDemoApi:()=>null,LemmaError:class extends Error{}}));

let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();localStorage.clear();
 fx.save.mockReset().mockImplementation(async input=>({noteNo:1,noteId:'note',cardId:'card',projectSlug:input.path.slug}));
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.unstubAllGlobals();});

it('uses the selected live path when its ID equals another path’s slug',async()=>{
 await act(async()=>root.render(<MemoryRouter><FirstCardPanel initial={{front:'Question',back:'Answer'}} stayOnSave/></MemoryRouter>));
 const trigger=host.querySelector<HTMLButtonElement>('button[aria-label^="Path: "]');
 expect(trigger).toBeTruthy();await act(async()=>trigger!.click());
 const choices=[...document.querySelectorAll<HTMLElement>('label.v7-radio-row,[role="option"]')]
  .filter(row=>row.textContent?.startsWith('Foundations'));
 expect(choices).toHaveLength(2);
 await act(async()=>(choices[1].querySelector('input')??choices[1]).click());
 await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(fx.save).toHaveBeenCalledWith(expect.objectContaining({
  path:{kind:'existing',id:fx.paths[1].id,slug:fx.paths[1].slug},
 }));
});

it('uses the owning screen’s empty decision without starting another library query',async()=>{
 fx.library.mockClear();
 await act(async()=>root.render(<MemoryRouter><FirstCardPanel libraryEmpty={false} hasPaths/></MemoryRouter>));
 expect(host.textContent).not.toContain('Create your first card');
 await act(async()=>root.render(<MemoryRouter><FirstCardPanel libraryEmpty hasPaths/></MemoryRouter>));
 expect(host.textContent).toContain('Create your first card');
 expect(fx.library).not.toHaveBeenCalled();
});
