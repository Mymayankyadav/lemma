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
    await expect(page.getByText('Access removed',{exact:true})).toBeVisible();
    await expect(page.getByRole('region',{name:'Simulation'})).toHaveCount(0);
    expect(requests).not.toContain('file bytes');
    expect(requests).not.toContain('rpc/workflow_publish');
    expect(requests).not.toContain('rpc/workflow_start');
  });
}
