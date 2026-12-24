import {getPayload} from 'payload'
import config from '@payload-config'
import {handleSubmit, errorResponse} from '../../../../../../waitlist/service'
export async function POST(request: Request, {params}: {params: Promise<{slug:string}>}) {
  try {return await handleSubmit(request,async () => (await getPayload({config})).db.pool,(await params).slug)} catch (error) {return errorResponse(error)}
}
