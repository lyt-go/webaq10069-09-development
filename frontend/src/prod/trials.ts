// 生产试验状态：与登记数据分开存放，关页/重开浏览器后仍在。
// 关键约束：原试验当时能确认的范围冻结保存；后续新证据只追加，不改写当时事实。

import type { ClosureResult } from './verifier'
import { reviewClosureFromSnapshots } from './verifier'

export type EvidenceScope = 'closed-loop' | 'partial' | 'foreign' | 'review'

export type TrialEvidence = {
  id: string
  kind: 'closure' | 'dynamic' | 'review'
  entryUrl: string
  version: string
  label: string
  hash: string
  capturedAt: string
  /** closed-loop：完整同版闭环；partial：只取到一部分；foreign：另一版本的迟到引用，不编入；review：事后复核。 */
  scope: EvidenceScope
  confirmedSegments: string[]
  missingSegments: string[]
  note: string
}

export type TrialStep = {
  at: string
  action: string
  detail: string
  evidenceId?: string
}

export type TrialPhase =
  | '开始'
  | '已进入试验'
  | '同版最后一段可取'
  | 'B已采集'
  | 'B迟到响应已到'
  | '页面已关闭'
  | '同版待办'
  | '已完成'

export type TrialRecord = {
  id: string
  strategyId: number
  strategyName: string
  cycleId: number
  cycleNo: string
  entryUrl: string
  entryVersion: string
  status: '进行中' | '已完成' | '同版待办'
  phase: TrialPhase
  /** 原确认开始时能确认的闭环范围，冻结保存。 */
  baseline: {
    ok: boolean
    reason: string
    closurePath: string[]
    confirmedSegments: string[]
    missingSegments: string[]
    capturedAt: string
  }
  /** 原试验开始时的闭环快照：用于关页后复查当时事实，不依赖当前地址。 */
  baselineSnapshot: ClosureResult
  /** 操作员自选的入口不会因别的入口成功而改变。 */
  selectedEntryUrl: string
  /** 演练：旧入口地址只剩已打开的首屏，重开时不可请求。 */
  oldEntryUnavailable: boolean
  evidence: TrialEvidence[]
  steps: TrialStep[]
  createdAt: string
  updatedAt: string
  note: string
}

const STORAGE_KEY = 'chunk-station:trials'
const CLOSURE_KEY = 'chunk-station:closures'

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback
  const raw = window.localStorage.getItem(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(key, JSON.stringify(value))
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

export function segmentKey(fromUrl: string, toUrl: string): string {
  return `${fromUrl} -> ${toUrl}`
}

// ===== 已核实的闭环存档 =====

export type StoredClosure = {
  id: string
  cycleId: number
  cycleLabel: string
  entryUrl: string
  entryVersion: string
  ok: boolean
  reason: string
  capturedAt: string
  result: ClosureResult
}

export function listClosures(): StoredClosure[] {
  return readJson<StoredClosure[]>(CLOSURE_KEY, [])
}

export function closureById(id: string): StoredClosure | undefined {
  return listClosures().find((item) => item.id === id)
}

/** 同一入口只保留最新一份闭环存档；另一入口的结论不会覆盖这一份。 */
export function saveClosure(result: ClosureResult, cycleId: number, cycleLabel: string): StoredClosure {
  const records = listClosures().filter((item) => item.entryUrl !== result.entryUrl)
  const stored: StoredClosure = {
    id: `CLOS-${Date.now().toString(36)}`,
    cycleId,
    cycleLabel,
    entryUrl: result.entryUrl,
    entryVersion: result.entryVersion,
    ok: result.ok,
    reason: result.reason,
    capturedAt: result.capturedAt,
    result,
  }
  writeJson(CLOSURE_KEY, [...records, stored])
  return stored
}

export function closuresForCycle(cycleId: number): StoredClosure[] {
  return listClosures().filter((item) => item.cycleId === cycleId)
}

// ===== 试验记录 =====

export function listTrials(): TrialRecord[] {
  return readJson<TrialRecord[]>(STORAGE_KEY, [])
}

export function trialById(id: string): TrialRecord | undefined {
  return listTrials().find((trial) => trial.id === id)
}

function writeTrials(records: TrialRecord[]): void {
  writeJson(STORAGE_KEY, records)
}

function nextId(records: TrialRecord[]): string {
  return `TRIAL-${String(records.length + 1).padStart(4, '0')}`
}

function mutate(id: string, updater: (trial: TrialRecord) => TrialRecord): TrialRecord | undefined {
  const records = listTrials()
  const index = records.findIndex((trial) => trial.id === id)
  if (index < 0) return undefined
  records[index] = { ...updater(records[index]), updatedAt: nowIso() }
  writeTrials(records)
  return records[index]
}

/**
 * 从一份已核实的闭环开始一次真实生产试验。
 * 这里冻结的是「本次实际取到的同版闭环」；不完整的分量不写进确认范围。
 */
export function startTrial(input: {
  strategyId: number
  strategyName: string
  cycleId: number
  cycleNo: string
  entryUrl: string
  closure: ClosureResult
  operatorNote: string
}): { ok: boolean; message: string; trial?: TrialRecord } {
  if (!input.closure.ok) {
    return { ok: false, message: `闭环未核实，不能打开试验：${input.closure.reason}` }
  }
  const records = listTrials()
  const existing = records.find(
    (trial) => trial.entryUrl === input.entryUrl && trial.status !== '已完成',
  )
  if (existing) {
    return {
      ok: false,
      message: `该入口已有未收尾的试验（${existing.id}，${existing.status}），请先按同版处理，不能另起一次覆盖当时事实`,
    }
  }
  const existingSameCycle = records.find(
    (trial) => trial.cycleId === input.cycleId && trial.status !== '已完成',
  )
  if (existingSameCycle) {
    return { ok: false, message: `环 ${input.cycleNo} 已有未收尾的试验（${existingSameCycle.id}），请先处理` }
  }
  const id = nextId(records)
  const at = nowIso()
  const confirmedSegments = input.closure.requiredSegments.map((edge) => segmentKey(edge.fromUrl, edge.resolvedUrl))
  const trial: TrialRecord = {
    id,
    strategyId: input.strategyId,
    strategyName: input.strategyName,
    cycleId: input.cycleId,
    cycleNo: input.cycleNo,
    entryUrl: input.closure.entryUrl,
    entryVersion: input.closure.entryVersion,
    status: '进行中',
    phase: '开始',
    baselineSnapshot: input.closure,
    baseline: {
      ok: true,
      reason: input.closure.reason,
      closurePath: [...input.closure.closurePath],
      confirmedSegments,
      missingSegments: [],
      capturedAt: input.closure.capturedAt,
    },
    selectedEntryUrl: input.closure.entryUrl,
    oldEntryUnavailable: false,
    evidence: [{
      id: `${id}-E1`,
      kind: 'closure',
      entryUrl: input.closure.entryUrl,
      version: input.closure.entryVersion,
      label: input.closure.entryScriptUrl,
      hash: input.closure.nodes.find((node) => node.url === input.closure.entryScriptUrl)?.hash ?? '',
      capturedAt: input.closure.capturedAt,
      scope: 'closed-loop',
      confirmedSegments,
      missingSegments: [],
      note: '原确认开始时已核实的生产闭环',
    }],
    steps: [
      { at, action: '启动试验', detail: `从原确认 ${input.cycleNo} / ${input.strategyName} 启动，入口 ${input.closure.entryUrl}`, evidenceId: `${id}-E1` },
    ],
    createdAt: at,
    updatedAt: at,
    note: input.operatorNote,
  }
  writeTrials([...records, trial])
  return { ok: true, message: `${id} 已启动，闭环 ${confirmedSegments.length} 段纳入确认范围`, trial }
}

export function appendEvidence(
  id: string,
  input: Omit<TrialEvidence, 'id'>,
): TrialRecord | undefined {
  return mutate(id, (trial) => {
    const evidence: TrialEvidence = { id: `${trial.id}-E${trial.evidence.length + 1}`, ...input }
    return {
      ...trial,
      evidence: [...trial.evidence, evidence],
      steps: [...trial.steps, {
        at: nowIso(),
        action: evidence.kind === 'dynamic' ? '采集动态分量' : '记录证据',
        detail: `${input.note}（${input.scope}，${input.entryUrl}）`,
        evidenceId: evidence.id,
      }],
    }
  })
}

export function recordStep(id: string, action: string, detail: string, phase?: TrialPhase): TrialRecord | undefined {
  return mutate(id, (trial) => ({
    ...trial,
    phase: phase ?? trial.phase,
    steps: [...trial.steps, { at: nowIso(), action, detail }],
  }))
}

export function setOldEntryUnavailable(id: string, unavailable: boolean): TrialRecord | undefined {
  return mutate(id, (trial) => ({
    ...trial,
    oldEntryUnavailable: unavailable,
    phase: unavailable ? '页面已关闭' : trial.phase,
    steps: [...trial.steps, {
      at: nowIso(),
      action: unavailable ? '关闭页面' : '重开页面',
      detail: unavailable
        ? '旧入口地址只剩已打开的首屏，之后的请求不可再取到旧版内容'
        : '从同版旧路径重新进入试验',
    }],
  }))
}

export function markTrialPending(id: string, note: string): TrialRecord | undefined {
  return mutate(id, (trial) => ({
    ...trial,
    status: '同版待办',
    phase: '同版待办',
    note,
    steps: [...trial.steps, { at: nowIso(), action: '留在同版待办', detail: note }],
  }))
}

/**
 * 完成试验只认「原试验自己的入口」当前核实通过；另一入口的成功不构成完成依据。
 */
export function completeTrial(id: string, evidenceComplete: boolean, note: string): { ok: boolean; message: string; trial?: TrialRecord } {
  const trial = trialById(id)
  if (!trial) return { ok: false, message: `没有找到试验 ${id}` }
  if (!evidenceComplete) {
    return { ok: false, message: '原试验入口当前未核实通过，也没有可采用的同版旧内容，不能显示已完成；请留在同版待办' }
  }
  if (trial.phase !== '同版最后一段可取' && trial.phase !== 'B迟到响应已到') {
    return { ok: false, message: '原试验尚未走到需要的那一步，不能标记完成' }
  }
  const updated = mutate(id, (current) => ({
    ...current,
    status: '已完成',
    phase: '已完成',
    note,
    steps: [...current.steps, { at: nowIso(), action: '完成试验', detail: note }],
  }))
  return { ok: true, message: `${id} 已按同版完成`, trial: updated }
}

/**
 * 关页重开后用当时快照复查：旧事实保持，不改写当时能确认的范围。
 */
export function reviewTrialSnapshot(trial: TrialRecord) {
  return reviewClosureFromSnapshots(trial.baselineSnapshot)
}

/**
 * 判断能否继续原试验：必须查到这一步使用的确切旧版内容（哈希与当时一致）。
 */
export function canContinueWithExactOldVersion(trial: TrialRecord, currentHash: string | null): { ok: boolean; message: string } {
  const recorded = trial.evidence.find((item) => item.scope === 'closed-loop')
  const expected = recorded?.hash || trial.baselineSnapshot.nodes.find((node) => node.url === trial.baselineSnapshot.entryScriptUrl)?.hash || ''
  if (!currentHash) {
    return { ok: false, message: '当前取不到旧版内容，只能留在同版待办' }
  }
  if (!expected) {
    return { ok: false, message: '本次没有可采用的旧版指纹，只能留在同版待办' }
  }
  if (currentHash !== expected) {
    return { ok: false, message: `当前取到的内容与当时旧版不一致（${currentHash.slice(0, 12)} ≠ ${expected.slice(0, 12)}），不能继续原试验` }
  }
  return { ok: true, message: '确认为同版旧内容，可继续原试验' }
}

export function removeTrial(id: string): void {
  writeTrials(listTrials().filter((trial) => trial.id !== id))
}

export function trialsForStrategy(strategyId: number): TrialRecord[] {
  return listTrials().filter((trial) => trial.strategyId === strategyId)
}
