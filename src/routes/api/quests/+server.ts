import { json } from '@sveltejs/kit'
import type { RequestHandler } from './$types'
import { getOpenQuests, getProcessingTime, getQuestHistory } from '$lib/services/quests'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
}

export const OPTIONS: RequestHandler = async ({ setHeaders }) => {
  setHeaders(corsHeaders)
  return new Response(null, { status: 204 })
}

export const GET: RequestHandler = async ({ setHeaders }) => {
  setHeaders(corsHeaders)

  const processingTime = getProcessingTime()
  const [processing, open, history] = await Promise.all([
    processingTime,
    processingTime.then((processing) => getOpenQuests(processing.days)),
    getQuestHistory()
  ])

  return json({ processing, open, history })
}
