import {expect,it} from 'vitest'
import {ledgerRiskLabel,marks} from '../../../src/features/exam/model'

it('describes estimated marks at risk with the ledger’s usual number format',()=>{
 expect(ledgerRiskLabel(17)).toBe('17 marks at risk')
 expect(ledgerRiskLabel(3.62)).toBe(`${marks(3.6)} marks at risk`)
 expect(ledgerRiskLabel(0)).toBe('0 marks at risk')
})
