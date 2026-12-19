import type {PayloadRequest} from 'payload'

export const enabledAdmin = (req: Pick<PayloadRequest, 'user'>) => req.user?.role === 'admin' && !req.user.disabled
