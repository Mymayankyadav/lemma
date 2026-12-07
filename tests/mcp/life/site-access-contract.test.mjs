import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {generateContracts} from '../../../contracts/generate.mjs';
import {phonePayload} from '../../../supabase/functions/mcp/browser-wire.ts';

const json = path => JSON.parse(readFileSync(new URL(`../../../contracts/${path}`,import.meta.url),'utf8'));

for (const name of ['request','revoke','list']) {
  test(`site-access-${name} shares every public and device fixture with the gateway validator`, () => {
    const schema = json(`v2/site-access-${name}.schema.json`);
    const fixtures = json(`v2/site-access-${name}.fixtures.json`);
    for (const [definition,valid,invalid] of [
      [schema,'valid','invalid'],
      ...(schema.$defs.Result ? [[schema.$defs.Result,'validResults','invalidResults']] : []),
      [schema.$defs.DeviceCommand,'validCommands','invalidCommands'],
      [schema.$defs.DeviceResult,'validDeviceResults','invalidDeviceResults'],
      ...(schema.$defs.BrowserRefused ? [[schema.$defs.BrowserRefused,'validBrowserRefusals','invalidBrowserRefusals']] : []),
    ]) {
      const check = phonePayload(definition,schema.$id);
      for (const [index,fixture] of fixtures[valid].entries()) {
        assert.equal(check(fixture),true,`${valid}[${index}]`);
      }
      for (const [index,fixture] of fixtures[invalid].entries()) {
        assert.equal(check(fixture),false,`${invalid}[${index}]`);
      }
    }
    for (const fixture of fixtures.invalidSemantic ?? []) {
      assert.equal(phonePayload(schema,schema.$id)(fixture),false,'semantic list invariant');
    }
  });
}

test('all registered site-access messages generate TypeScript and Kotlin without output drift', () => {
  const generated = generateContracts();
  assert.equal(readFileSync(new URL('../../../src/contracts/index.ts',import.meta.url),'utf8'),generated.ts);
  for (const name of ['SiteAccessRequestInput','SiteAccessRevokeInput','SiteAccessList',
    'SiteAccessRequestDeviceCommand','SiteAccessRequestDeviceResult','SiteAccessRevokeDeviceCommand','SiteAccessRevokeDeviceResult',
    'SiteAccessListDeviceCommand','SiteAccessListDeviceResult']) {
    assert.ok(generated.ts.includes(`export interface ${name} {`),name);
    assert.ok(generated.kotlin.includes(`data class ${name}(`),name);
  }
  for (const name of ['SiteAccessRequestResult','SiteAccessRequestPhoneResult','SiteAccessRevokeTarget']) {
    assert.ok(generated.ts.includes(`export type ${name} = `),name);
    assert.ok(generated.kotlin.includes(`sealed interface ${name}`),name);
  }
});
