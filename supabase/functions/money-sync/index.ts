import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { handleMoneySync } from './handler.ts'

Deno.serve(handleMoneySync)
