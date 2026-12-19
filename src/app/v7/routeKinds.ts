import {v7ScreenFor} from '../v7Kit';
import {isFlagOn} from '../../flags';

export function v8WorkspaceNavigationEnabled(){
 return isFlagOn('v7Shell')&&isFlagOn('v8Look')&&(isFlagOn('osNav')||isFlagOn('v12Look'));
}

export function isImmersiveWorkspace(path:string){
 const screen=v7ScreenFor(path);
 return screen==='focus'||screen==='close-day'||screen==='pad'||screen==='review-run'||screen==='tutor';
}
