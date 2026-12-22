import {expect, test} from '@playwright/test';
import {prepareLiveTutor, liveTutorFixtureResponse} from '../helpers/live-tutor';

for (const [width,height,theme] of [[390,844,'graph'],[1180,820,'graph-night']] as const) {
  test('one run separates admission, reading and revocation · '+width, async ({page}) => {
    await page.setViewportSize({width,height});
    const {payload} = await prepareLiveTutor(page,true,{id:'55555555-5555-4555-8555-555555555555'});
    const task = 'classroom-task', expires = '2099-04-01T09:00:00Z';
    let binding: Record<string,unknown> | null = null;
    const file = {name:'Proof.pdf',size:12,mime:'application/pdf',ref:'lesson-version',
      version:1,manager:'Workspace manager',admitted:true,expires};
    const requests: string[] = [];
    let lost = true;
    await page.route('**/rest/v1/**', route => {
      const request = route.request();
      const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
      requests.push(resource);
      switch (resource) {
        case 'rpc/workflow_task_contexts': return route.fulfill({json:[{
          task_ref:task, title:'Classroom', participant_ref:'main-member', retention_until:expires,
        }]});
        case 'rpc/workflow_input_options': return route.fulfill({json:{
          reader:'Reader', manager:'Workspace manager', until:expires, files:[file]
        }});
        case 'rpc/workflow_input_bind': {
          const args = request.postDataJSON();
          expect(args.p_read).toBe(false);
          expect(args.p_version).toBe(file.ref);
          expect(args.p_offer).toBeNull();
          binding = {id:args.p_id, task, version:file.ref, name:file.name, reader:'Reader', number:1,
            alias:args.p_mapping.alias, port:args.p_mapping.port, expires,state:'Waiting for read access'};
          return route.fulfill({json:{binding, staging:null}});
        }
        case 'rpc/workflow_input_draft': return route.fulfill({json:binding ? [binding] : []});
        case 'rpc/workflow_input_access': {
          expect(request.postDataJSON().p_phase).toBe('revoke');
          if (lost) { lost = false; return route.abort(); }
          const result = {...binding,state:'Expired — choose again'};
          binding = null;
          return route.fulfill({json:result});
        }
        default: return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)});
      }
    });
    await page.route('**/storage/v1/**', route => { requests.push('file bytes'); return route.abort(); });
    await page.goto('./?demo=0&theme='+theme+'&flags=v7Shell,v6Shell,life,workflows,fileIntake,driveTasks#/life?section=workflows');
    await page.getByLabel('Publishing task').selectOption(task);
    await page.getByRole('button',{name:'New workflow'}).click();
    await page.getByText('Inputs, results and resources',{exact:true}).click();
    await page.getByRole('group',{name:'Inputs',exact:true}).getByLabel('Type').selectOption('document');
    await page.getByRole('button',{name:'Add resource'}).click();
    const resource = page.getByRole('group',{name:'Resource 1'});
    await resource.getByLabel('Kind').selectOption('file');
    await resource.getByLabel('Type').selectOption('document');
    await page.getByRole('button',{name:'Choose task file'}).click();
    await page.getByRole('button',{name:/Proof\.pdf/}).click();
    await expect(page.getByRole('checkbox',{name:/Allow Reader/})).not.toBeChecked();
    await expect(page.getByText('The run will pause and ask before the first read.')).toBeVisible();
    await page.getByRole('button',{name:'Bind input'}).click();
    await expect(page.getByText(/Proof\.pdf.*Waiting for read access/)).toBeVisible();
    await page.getByRole('button',{name:'Preview',exact:true}).click();
    await expect(page.getByRole('region',{name:'Simulation'})).toBeVisible();
    await page.getByRole('button',{name:'Revoke',exact:true}).click();
    await expect(page.getByText('Could not confirm that access was removed. The file may still be readable. Try Revoke again.')).toBeVisible();
    await expect(page.getByText('Access removed',{exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Revoke',exact:true}).click();
    await expect(page.getByText('Access removed',{exact:true})).toBeVisible();
    await expect(page.getByRole('region',{name:'Simulation'})).toHaveCount(0);
    expect(requests).not.toContain('file bytes');
    expect(requests).not.toContain('rpc/workflow_publish');
    expect(requests).not.toContain('rpc/workflow_start');
  });
}

test('Stop and Revoke stay on a live run while the file features are off', async ({page}) => {
  const {payload} = await prepareLiveTutor(page,true,{id:'55555555-5555-4555-8555-555555555555'});
  const task = 'classroom-task', run = 'f2a78cd5-179a-4610-ab9d-d008dc35dd47', expires = '2099-04-01T09:00:00Z';
  const row = {id:'20000000-0000-4000-8000-000000000001',port:'source',name:'Proof.pdf',number:1,reader:'Reader',
    allowed:true,run,expires};
  let open = [row];
  const requests: string[] = [];
  payload['rpc/workflow_run_views'] = [{run_id:run,plan_id:'Study',revision:1,generation:0,epoch:0,version:1,state:'running',
    node_id:'start',loop_path:[],deadline:expires,next_wake:null,stale:false,owner_paused:false,can_resume:false,
    events:[],effects:[],decision:null}];
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    requests.push(resource);
    if (resource === 'rpc/workflow_input_open') return route.fulfill({json:open});
    if (resource === 'rpc/workflow_input_access') {
      open = [];
      return route.fulfill({json:{id:row.id,task,alias:'evidence',port:'source',version:'lesson-version',name:row.name,
        reader:'Reader',number:1,expires,state:'Expired — choose again'}});
    }
    return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)});
  });
  await page.goto('./?demo=0&flags=v7Shell,v6Shell,life,-workflows,-fileIntake,-driveTasks#/life?section=workflows&task='+task+'&run='+run);
  const files = page.getByRole('region',{name:'Files for this run'});
  await expect(page.getByRole('region',{name:'Workflow run'}).getByRole('button',{name:'Stop'})).toBeVisible();
  expect(requests).not.toContain('rpc/workflow_input_open');
  await files.getByRole('button',{name:'Check access'}).click();
  await expect(files.getByText('source · v1 · Allowed for this run')).toBeVisible();
  await files.getByRole('button',{name:'Revoke',exact:true}).click();
  await expect(files.getByText('Access removed',{exact:true})).toBeVisible();
  await expect(files.getByRole('button',{name:'Revoke',exact:true})).toHaveCount(0);
});
