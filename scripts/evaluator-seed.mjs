// Emit SQL for a new, empty evaluator database. Never copy the local password
// or create a login that can manage a synthetic business.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const seed = readFileSync(new URL('../supabase/seed.sql', import.meta.url), 'utf8')
const assignment = /v_pw text := extensions\.crypt\('[^']+', extensions\.gen_salt\('bf'\)\);/g
assert.equal(seed.match(assignment)?.length, 2, 'Review the changed local seed before publishing')
const fixtures = seed.replace(assignment, 'v_pw text := NULL;')
assert.doesNotMatch(fixtures, /extensions\.crypt|SamatvaLocal/i)
process.stdout.write(`begin;
do $$
begin
  if exists (select from auth.users) or exists (select from public.organizations) then
    raise exception 'Refusing to seed a nonempty project';
  end if;
end $$;
${fixtures}
do $$
begin
  if exists (select from auth.users where encrypted_password is not null) then
    raise exception 'Demo fixtures must not accept passwords';
  end if;
end $$;
commit;
`)
