import {exampleGroups} from '../../../../src/actions/examples';
import {ExamplesPage} from '../../../../src/features/search/line/Understands';

export const screens={
  '31':()=> <ExamplesPage groups={exampleGroups} close={()=>{}} write={()=>{}}/>,
};
