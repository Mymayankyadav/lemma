export function fixture(revision = 1) {
  const type = {shape:'series',unit:'count',nullable:true}
  const expression = {op:'read',name:'counts'}
  return {
    id:'morning',revision,host_version:1,
    manifest:{title:'Counts',purpose:'summary',history_days:7,placements:[{placement:'goal',slot:'morning-goal'}]},
    inputs:[{alias:'counts',source:'study.completed',field:'total',...type}],
    calculation:JSON.stringify({version:1,inputs:{counts:type},expression}),
    layout:JSON.stringify({version:1,root:{kind:'table'}}),
    fixtures:[{sample:'boundary',expect:[1,2,3]},{sample:'missing',expect:[1,null,3]}],
    output:{field:'count',...type},
  }
}
