import assert from 'node:assert/strict';

export async function verifyLifeTodayCalendar(db, owner, authenticate) {
  await db.exec('reset role');
  const [{zone}] = (await db.query(`select case when extract(hour from now() at time zone 'UTC') >= 12
    then 'UTC' else 'Etc/GMT-12' end as zone`)).rows;
  const original = (await db.query('select time_zone from public.settings where user_id=$1', [owner])).rows[0].time_zone;
  await db.query('update public.settings set time_zone=$2 where user_id=$1', [owner, zone]);
  const {rows} = await db.query(`insert into public.life_activity_items(user_id,dedupe_key,kind,title,occurred_at,expires_at)
    select $1,'today-calendar-'||title,'seminar',title,stamp,now()+interval '7 days' from (values
      ('Date-only today',(((now() at time zone $2)::date + time '09:00') at time zone $2)),
      ('Date-only yesterday',((((now() at time zone $2)::date-1) + time '09:00') at time zone $2)),
      ('Elapsed exact time',now()-interval '1 minute'),
      ('Upcoming exact time',now()+interval '1 hour'),
      ('Unconfirmed time',now()+interval '30 minutes')
    ) fixture(title,stamp) returning id,title`, [owner, zone]);
  for (const row of rows) await db.query(`insert into lemma_life.sync_activity_metadata(user_id,activity_id,schedule_precision)
    values ($1,$2,$3)`, [owner, row.id, row.title.startsWith('Date-only') ? 'date' : row.title === 'Unconfirmed time' ? 'unknown' : 'exact']);
  await authenticate();
  const seminar = async () => (await db.query('select public.home_summary() as data')).rows[0].data.life.rows.find(row => row.kind === 'seminar');
  assert.equal((await seminar()).title, 'Date-only today', 'an unknown start time remains addable after its 09:00 placeholder');
  assert.equal((await seminar()).schedule_precision, 'date');
  await db.exec('reset role');
  await db.query('update public.life_activity_items set dismissed=true where id=$1', [rows.find(row => row.title === 'Date-only today').id]);
  await authenticate();
  assert.equal((await seminar()).title, 'Upcoming exact time', 'yesterday, elapsed and unconfirmed events are excluded');
  await db.exec('reset role');
  await db.query('delete from public.life_activity_items where id=any($1::uuid[])', [rows.map(row => row.id)]);
  await db.query('update public.settings set time_zone=$2 where user_id=$1', [owner, original]);
  await authenticate();
  console.log('PASS Today keeps date-only seminars through the owner’s civil day and excludes prior-day, elapsed and unconfirmed events.');
}
