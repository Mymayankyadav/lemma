import { webcrypto } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { moneyInsights } from '../../../../supabase/functions/money-engine/insights'
import { verifyReferenceSignature, validateReferencePacket } from '../../../../supabase/functions/money-sync/references'

describe('Money service computations',()=>{
  it('creates bounded suggestions from owner evidence without emitting ledger writes',()=>{
    const result=moneyInsights({id:'job',owner:'owner',watermark:'wm1',
      entries:[
        {id:'a',on:'2026-11-25',kind:'purchase',amountMinor:-12000,merchant:'Swiggy',reference:'ABC01'},
        {id:'b',on:'2026-11-25',kind:'purchase',amountMinor:-12000,merchant:'Swiggy',reference:'ABC02'},
      ],
      categories:[{id:'delivery-cat',key:'food.delivery'}],
      observations:[
        {id:'statement',on:'2026-11-25',source:'statement',direction:'debit',amountMinor:12000,reference:'123456789012',merchant:'Swiggy'},
        {id:'alert',on:'2026-11-25',source:'sms',direction:'debit',amountMinor:12000,reference:'123456789012',merchant:'Swiggy'},
      ],
      reconciliations:[{id:'recon',status:'open',differenceMinor:12000,unmatchedEntries:1,unmatchedRows:0}],
    })
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({kind:'duplicate_suspect',refId:'b'}),
      expect.objectContaining({kind:'reconcile_difference',refId:'recon'}),
      expect.objectContaining({kind:'category_uncertain',meta:{categoryId:'delivery-cat',probability:.9,source:'dictionary'}}),
      expect.objectContaining({kind:'match_uncertain',refId:'alert',meta:expect.objectContaining({exactReference:true})}),
    ]))
  })

  it('carries observed recurrence, skip risk and fitted amount to owner review', () => {
    const data = [['2026-07-10', 90000], ['2026-08-10', 136000], ['2026-09-10', 117000], ['2026-10-10', 170000]] as const
    const entries = data.map(([on, cost], i) => ({
      id: String(i), on, kind: 'purchase', amountMinor: -cost, merchant: 'Electric utility', accountId: 'bank',
    }))
    const suggestion = moneyInsights({ id: 'job', owner: 'owner', watermark: 'wm', entries })
      .find(row => row.kind === 'series_confirm')
    expect(suggestion?.meta).toMatchObject({
      series: { cadence: 'monthly', amountMinor: 126500, nextOn: '2026-11-10' },
      anchor: { kind: 'day_of_month', day: 10 },
      skipProbability: 1 / 14,
      amount: { kind: 'variable', p90Minor: 170000, model: { shape: 5 } },
    })
  })

  it('checks a provider signature over exact bytes and rejects look-alike hosts',async()=>{
    vi.stubGlobal('crypto',webcrypto)
    try {
      const source={provider:'amfi',sourceUrl:'https://portal.amfiindia.com/spages/NAVAll.txt',quotes:[{on:'2026-11-27',price:'33.3146'}]}
      const secret='unit-test-only-signature-secret-12345'
      const bytes=new TextEncoder().encode(JSON.stringify(source))
      const key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
      const signature=Buffer.from(await webcrypto.subtle.sign('HMAC',key,bytes)).toString('hex')
      expect(await verifyReferenceSignature(bytes,signature,secret)).toBe(true)
      expect(await verifyReferenceSignature(new TextEncoder().encode(JSON.stringify({...source,quotes:[]})),signature,secret)).toBe(false)
      expect(validateReferencePacket(source)?.provider).toBe('amfi')
      expect(validateReferencePacket({...source,sourceUrl:'https://portal.amfiindia.com.other.test'})).toBeNull()
      expect(validateReferencePacket({...source,sourceUrl:'https://portal.amfiindia.com@other.test'})).toBeNull()
    } finally { vi.unstubAllGlobals() }
  })
})

it('binds qualification to the exact compiled money model source manifest',async()=>{
  const [{moneyEngineSourceFingerprint},{moneyEngineCodeSha256}]=await Promise.all([
    import('../../../../research/money-sim/source'),import('../../../../supabase/functions/money-engine/source'),
  ])
  expect(await moneyEngineSourceFingerprint(process.cwd())).toBe(moneyEngineCodeSha256)
})
