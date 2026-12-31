// Local executable semantics for setup documents; not a Make runtime or provider mock.
export function resolve(value, context) {
  if (typeof value !== 'string') return value
  const match = /^\{\{([^{}]+)\}\}$/.exec(value)
  return match ? match[1].split('.').reduce((node, key) => node?.[key], context) : value
}
export function actionAllowed(definition, context) {
  const action = definition.modules.find(module => module.module.startsWith('grow:'))
  // Unresolved private configuration must never authorize.
  const secret = context.private?.headerSecret
  if (typeof secret !== 'string' || secret.length < 32 || secret.includes('{{')) return false
  return action.filter.conditions.some(group => group.every(condition => {
    const value = resolve(condition.a, context)
    if (condition.o === 'exist') return value !== undefined && value !== null && value !== ''
    if (condition.o === 'oneOf') return condition.values.includes(value)
    if (condition.o === 'equal') return value === resolve(condition.b, context)
    if (condition.o === 'exactNotifyDestination') {
      const origin = resolve(condition.origin, context)
      if (typeof origin !== 'string' || typeof value !== 'string') return false
      try {
        const url = new URL(origin)
        if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.port) return false
        const path = value.slice(origin.length)
        const match = new RegExp(condition.pathPattern).exec(path)
        return value.startsWith(origin) && match !== null && match[0] === path
      } catch { return false }
    }
    return false
  }))
}
export function serializeResponse(definition, context) {
  const serializer = definition.modules.find(module => module.module === 'structured:CreateJSON')
  return JSON.stringify(Object.fromEntries(Object.entries(serializer.config.object).map(([key, value]) => [key, resolve(value, context)])))
}
