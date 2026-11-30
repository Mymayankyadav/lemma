import {expect,test,vi} from 'vitest'

// The always-mounted ToastHost must not pull Markdown/KaTeX into the 4x-CPU
// cold Today entry when no notification is visible. Rich text still loads
// on demand when a notification actually contains mathematical markup.
vi.mock('../../../src/ui/Tex',()=>{
 throw new Error('Rich Markdown/KaTeX evaluated during empty ToastHost startup')
})
vi.mock('motion/react',()=>{
 throw new Error('Motion runtime evaluated during empty ToastHost startup')
})

test('the empty toast host loads without the rich renderer or Motion runtime',async()=>{
 const module=await import('../../../src/ui/Toast')
 expect(typeof module.ToastHost).toBe('function')
 expect(typeof module.toast).toBe('function')
})
