import { describeStep2 } from './step2.js'

export const ARTIFACT_VERSION = 'route-a/old'

export function describeStep1() {
  return `山脊段 ${describeStep2()}`
}
