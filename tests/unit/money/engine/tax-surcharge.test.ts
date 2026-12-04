import { describe, expect, it } from 'vitest'
import { disposeFifo, estimateCapitalTax, type TaxClass } from '../../../../supabase/functions/_shared/money/rebalance'

function sale(taxClass: TaxClass, acquiredOn: string) {
  return disposeFifo([
    { id: 'lot', account: 'account', instrument: 'instrument', acquiredOn,
      units: 10, costMinor: 1_000_000, taxClass },
  ], { account: 'account', instrument: 'instrument', units: 10,
    priceMinorPerUnit: 200_000, saleOn: '2026-11-30' })!
}

describe('capital gains surcharge by holding term', () => {
  it.each(['listed_other', 'unlisted_other', 'specified_debt'] as const)(
    'caps long-term %s surcharge before cess', taxClass => {
      const estimate = estimateCapitalTax([sale(taxClass, '2022-01-01')], {
        marginalRate: .30, surchargeRate: .25,
      })!
      expect(estimate.rows[0].term).toBe('long')
      // ₹10,000 gain × 12.5% tax × 1.15 surcharge × 1.04 cess.
      expect(estimate.totalMinor).toBe(149_500)
    },
  )

  it.each(['listed_other', 'unlisted_other'] as const)(
    'retains the supplied slab surcharge for short-term %s gains', taxClass => {
      const estimate = estimateCapitalTax([sale(taxClass, '2026-11-01')], {
        marginalRate: .30, surchargeRate: .25,
      })!
      expect(estimate.rows[0].term).toBe('short')
      expect(estimate.totalMinor).toBe(390_000)
    },
  )

  it('does not apply the long-term cap to debt deemed short-term by acquisition date', () => {
    const estimate = estimateCapitalTax([sale('specified_debt', '2023-04-01')], {
      marginalRate: .30, surchargeRate: .25,
    })!
    expect(estimate.rows[0].term).toBe('short')
    expect(estimate.totalMinor).toBe(390_000)
  })

  it('preserves the equity short-term cap without increasing lower surcharge rates', () => {
    const disposal = sale('equity_stt', '2026-11-01')
    expect(estimateCapitalTax([disposal], { surchargeRate: .25 })!.totalMinor).toBe(239_200)
    expect(estimateCapitalTax([disposal], { surchargeRate: .10 })!.totalMinor).toBe(228_800)
  })
})
