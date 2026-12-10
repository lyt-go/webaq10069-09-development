import { ARTIFACT_VERSION as ENTRY_VERSION, renderRouteA } from './entry.js'

export const ARTIFACT_VERSION = 'route-a/old'

export function describeStep2() {
  return `东谷段沿用入口确认 ${ENTRY_VERSION}，可回到 ${renderRouteA.name || 'renderRouteA'}`
}
