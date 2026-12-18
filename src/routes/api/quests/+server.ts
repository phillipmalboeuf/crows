import { json } from '@sveltejs/kit'
import type { RequestHandler } from './$types'
import { getOpenQuests, getProcessingTime, getQuestHistory } from '$lib/services/quests'

export const GET: RequestHandler = async ({ setHeaders }) => {
  const processingTime = getProcessingTime()
  const [processing, open, history] = await Promise.all([
    processingTime,
    processingTime.then((processing) => getOpenQuests(processing.days)),
    getQuestHistory()
  ])

  setHeaders({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  })

  return json({ processing, open, history })
}
