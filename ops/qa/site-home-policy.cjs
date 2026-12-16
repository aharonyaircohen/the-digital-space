'use strict'
const imageHosts = new Set(['images.unsplash.com', 'images.pexels.com'])
function allowRequest({url, method, resourceType}, base) {
  const target = new URL(url)
  if (!['GET', 'HEAD'].includes(method)) return false
  return target.origin === new URL(base).origin ||
    (method === 'GET' && resourceType === 'image' && target.protocol === 'https:' && imageHosts.has(target.hostname))
}
function imageFailures(images) {
  return images.filter(i => !i.complete || i.naturalWidth <= 0).map(i => i.src)
}
module.exports = {allowRequest, imageFailures}
