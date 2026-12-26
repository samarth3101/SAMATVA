import test from 'node:test'
import assert from 'node:assert/strict'
import { businessDesk, deskModes } from '../lib/workspace-nav.ts'
import type { WorkspaceDTO } from '../lib/types.ts'

const studio: WorkspaceDTO = {organization_id:'studio', kind:'shop',slug:'bindery',name:'Bindery',locality:'Pune',role:'owner',capabilities:['buy','service_provider']}
test('service-only organizations open the service queue even with a stale retail preference', () => {
  assert.deepEqual(deskModes(studio), ['service_provider'])
  assert.equal(businessDesk(studio,'sell_retail'),'/procurement?org=studio&mode=service_provider#services')
})
test('hybrid workspaces retain the chosen business mode and support legacy records', () => {
  const hybrid: WorkspaceDTO = {...studio, capabilities:['sell_retail','sell_wholesale','procure','service_provider']}
  assert.equal(businessDesk(hybrid,'sell_wholesale'),'/supplier?org=studio')
  assert.equal(businessDesk(hybrid,'procure'),'/procurement?org=studio&mode=procure')
  assert.equal(businessDesk(hybrid,'service_provider'),businessDesk(studio))
  assert.equal(businessDesk({...studio,capabilities:undefined}),'/merchant?org=studio')
})
