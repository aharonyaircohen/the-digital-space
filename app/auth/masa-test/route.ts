import {getPayload} from 'payload'
import config from '@payload-config'
import {syntheticMasaLogin} from '../../../journey/synthetic-login'
export const runtime='nodejs'
export async function GET(request:Request){return syntheticMasaLogin(await getPayload({config}),request)}
