import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { handleMoneyWorker } from './handler.ts'

Deno.serve(handleMoneyWorker)
