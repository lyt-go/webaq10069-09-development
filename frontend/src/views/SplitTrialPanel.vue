<template>
  <section class="page" data-module="split">
    <header class="page-head">
      <div>
        <h2>拆分策略 · 生产试验</h2>
        <p class="page-desc">
          从循环依赖页核实的生产闭环里选择已确认的环 A，再决定能否打开一次真实生产试验；缺证项单独待核。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="refresh-strategy-trials" @click="refresh">刷新</button>
      </div>
    </header>

    <p v-if="flash" class="flash" :class="flashKind === 'bad' ? 'error-text' : 'ok-text'" data-testid="strategy-flash">{{ flash }}</p>

    <section class="trial-block">
      <header class="block-head">
        <h3>已核实的闭环（可选）</h3>
        <span class="muted">只有已核实闭环才能打开试验；未核实的环与缺证项留在待核清单。</span>
      </header>
      <div class="row">
        <label class="filter-item">
          <span>按环筛选</span>
          <select v-model="selectedCycleFilter" data-testid="closure-cycle-filter">
            <option :value="null">全部环</option>
            <option v-for="cycle in cycleOptions" :key="cycle.id" :value="cycle.id">{{ cycle.label }}</option>
          </select>
        </label>
      </div>
      <table class="data-table mini">
        <thead>
          <tr><th>关联环</th><th>入口</th><th>版本</th><th>闭环</th><th>取证时间</th><th>动作</th></tr>
        </thead>
        <tbody>
          <tr
            v-for="closure in filteredClosures"
            :key="closure.id"
            :data-testid="`closure-option-${closure.id}`"
            :data-ok="closure.ok ? 'true' : 'false'"
          >
            <td>{{ closure.cycleLabel }}</td>
            <td><code>{{ shortUrl(closure.entryUrl) }}</code></td>
            <td>{{ closure.entryVersion || '—' }}</td>
            <td>
              <span :class="closure.ok ? 'ok-text' : 'missing-title'">{{ closure.ok ? '已核实闭环' : '未核实' }}</span>
              <div class="muted">{{ closure.reason }}</div>
              <div v-if="!closure.ok && closure.result.missing.length" class="missing-title">
                缺证：{{ closure.result.missing.map((item) => item.reference).join('、') }}
              </div>
            </td>
            <td>{{ closure.capturedAt }}</td>
            <td class="row-actions">
              <button class="link" type="button" data-testid="apply-closure" :disabled="!closure.ok" @click="applyClosure(closure)">应用到本策略</button>
              <span class="tag" v-if="closure.id === selectedClosureId">已选</span>
            </td>
          </tr>
          <tr v-if="!filteredClosures.length">
            <td colspan="6" class="empty-state">还没有生产闭环记录，请先在循环依赖页核对</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="trial-block">
      <header class="block-head">
        <h3>拆分策略确认</h3>
        <span class="muted">经办人先选中自己已确认的策略，再验证它能否调起真实生产试验。</span>
      </header>
      <table class="data-table">
        <thead>
          <tr>
            <th>策略名称</th><th>分割依据</th><th>产出数量</th><th>当前状态</th><th>已选</th><th>动作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in strategyRows" :key="String(row.id)" :data-testid="`strategy-row-${row.id}`" :data-status="String(row.status)">
            <td>{{ row['策略名称'] || '—' }}</td>
            <td>{{ row['分割依据'] || '—' }}</td>
            <td>{{ row['产出数量'] || '—' }}</td>
            <td>{{ row.status }}</td>
            <td>
              <input
                type="radio"
                name="selected-strategy"
                :value="row.id"
                :data-testid="`strategy-select-${row.id}`"
                :checked="selectedStrategyId === Number(row.id)"
                @change="selectStrategy(row)"
              />
            </td>
            <td class="row-actions">
              <button class="link" type="button" :data-testid="`strategy-action-${row.id}-确认策略`" @click="confirmStrategy(row)">确认策略</button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="trial-block trial-start">
      <header class="block-head">
        <h3>打开真实生产试验</h3>
        <span class="muted">选中已验证的闭环后，由本策略提交原试验的确认并实际进入试验。</span>
      </header>
      <div class="row">
        <span class="tag">已选策略</span>
        <strong data-testid="selected-strategy-label">{{ selectedStrategy?.['策略名称'] || '（未选择）' }}</strong>
        <span class="tag">闭环</span>
        <strong data-testid="selected-closure-label">{{ selectedClosure ? `${shortUrl(selectedClosure.entryUrl)} · ${selectedClosure.entryVersion}` : '（未选择）' }}</strong>
        <span class="tag">关联环</span>
        <strong data-testid="selected-cycle-label">{{ selectedCycle?.label || '（未选择）' }}</strong>
      </div>
      <div class="row">
        <label class="filter-item closure-field">
          <span>关联环</span>
          <select v-model="selectedCycleId" data-testid="trial-cycle">
            <option v-for="cycle in cycleOptions" :key="cycle.id" :value="cycle.id">{{ cycle.label }}</option>
          </select>
        </label>
        <button class="btn primary" type="button" data-testid="start-trial" :disabled="!canStart" @click="startRealTrial">
          提交原试验确认并进入试验
        </button>
      </div>
      <p v-if="blockMessage" class="hint-text" data-testid="start-blocker">{{ blockMessage }}</p>
      <p v-else class="hint-text ok-text" data-testid="start-ready">已核实闭环与已确认策略匹配，可以打开真实生产试验</p>
    </section>

    <section class="trial-block" v-if="strategyTrials.length">
      <header class="block-head">
        <h3>本策略的试验记录</h3>
        <span class="muted">操作员当时选中的 A 不会因别的入口成功而改变；另一版本的迟到响应另列。</span>
      </header>

      <article v-for="trial in strategyTrials" :key="trial.id" class="trial-card" :data-testid="`trial-card-${trial.id}`">
        <header class="trial-card-head">
          <strong>{{ trial.id }}</strong>
          <span class="tag">{{ trial.status }}</span>
          <span class="tag">{{ trial.phase }}</span>
          <span class="muted">{{ trial.strategyName }} · 环 {{ trial.cycleNo }}</span>
          <span class="muted">原入口 {{ shortUrl(trial.entryUrl) }} · {{ trial.entryVersion }}</span>
          <span v-if="trial.oldEntryUnavailable" class="missing-title" data-testid="old-entry-unavailable">旧入口地址只剩已打开的首屏</span>
          <span v-if="continuedViaArchive(trial)" class="tag" data-testid="continued-via-archive">已按确切旧版重新核对</span>
        </header>

        <p class="muted" data-testid="baseline-range">
          原确认范围：{{ trial.baseline.confirmedSegments.length }} 段（{{ trial.baseline.reason }}）
        </p>
        <ol class="closure-path mini" data-testid="trial-closure-path">
          <li v-for="(url, index) in trial.baseline.closurePath" :key="url + index">
            <code>{{ shortUrl(url) }}</code>
            <span v-if="index === trial.baseline.closurePath.length - 1" class="path-tag">回到起点</span>
          </li>
        </ol>

        <div class="row trial-actions">
          <button class="btn" type="button" :data-testid="`enter-trial-${trial.id}`" @click="enterTrial(trial)">实际进入生产试验</button>
          <button class="btn" type="button" :data-testid="`final-segment-${trial.id}`" :disabled="trial.phase === '开始'" @click="requestFinalSegment(trial)">
            请求同版最后一段
          </button>
          <button class="btn" type="button" :data-testid="`collect-b-${trial.id}`" @click="collectB(trial)">切换到另一入口采集 B</button>
          <button class="btn" type="button" :data-testid="`deliver-b-${trial.id}`" :disabled="!bCollected[trial.id]" @click="deliverBLate(trial)">
            让 B 的迟到响应真正到达
          </button>
          <button class="btn" type="button" :data-testid="`close-page-${trial.id}`" @click="closeOldEntry(trial)">关闭页面（旧入口只剩首屏）</button>
          <button class="btn" type="button" :data-testid="`reopen-trial-${trial.id}`" @click="reopenTrial(trial)">重开原试验：核对旧路径</button>
          <button class="btn" type="button" :data-testid="`continue-with-archive-${trial.id}`" @click="continueWithArchivedVersion(trial)">
            用确切旧版内容继续
          </button>
          <button class="btn" type="button" :data-testid="`compare-b-${trial.id}`" @click="compareWithB(trial)">对照真正取到 B 的闭环</button>
          <button class="btn" type="button" :data-testid="`review-trial-${trial.id}`" @click="reviewTrial(trial)">用当时快照复查闭环</button>
          <button class="btn" type="button" :data-testid="`complete-trial-${trial.id}`" @click="finishTrial(trial)">按同版完成试验</button>
          <button class="btn ghost" type="button" :data-testid="`close-trial-${trial.id}`" @click="markPending(trial)">留在同版待办</button>
        </div>

        <div v-if="trial.oldEntryUnavailable" class="row">
          <span class="muted">当前继续原试验需要确切旧版内容：</span>
          <button class="btn" type="button" :data-testid="`check-old-content-${trial.id}`" @click="checkOldContent(trial)">查询同版旧内容</button>
          <button class="btn" type="button" :data-testid="`continue-new-entry-${trial.id}`" @click="tryOtherEntry(trial)">尝试从当前另一入口继续</button>
        </div>

        <section v-if="actionNoteOf(trial.id)" class="review-box" :data-testid="`trial-action-note-${trial.id}`">
          <strong :class="actionNoteOf(trial.id)?.ok ? 'ok-text' : 'missing-title'">{{ actionNoteOf(trial.id)?.message }}</strong>
        </section>

        <section v-if="reviewResult[trial.id]" class="review-box" :data-testid="`trial-review-${trial.id}`">
          <strong :class="reviewResult[trial.id]?.ok ? 'ok-text' : 'missing-title'">{{ reviewResult[trial.id]?.reason }}</strong>
          <ul>
            <li v-for="edge in reviewResult[trial.id]?.verifiedSegments || []" :key="edge.fromUrl + edge.resolvedUrl">
              已核实：<code>{{ shortUrl(edge.fromUrl) }}</code> → <code>{{ shortUrl(edge.resolvedUrl) }}</code>
            </li>
            <li v-for="item in reviewResult[trial.id]?.missingSegments || []" :key="item.resolvedUrl">
              缺证：<code>{{ item.reference }}</code> → <code>{{ shortUrl(item.resolvedUrl) }}</code>（{{ item.reason }}）
            </li>
            <li v-for="item in reviewResult[trial.id]?.foreignSegments || []" :key="item.resolvedUrl">
              另一版本：<code>{{ shortUrl(item.resolvedUrl) }}</code>（{{ item.reason }}）
            </li>
          </ul>
        </section>

        <h4>证据（当时确认范围与后续核对分开列）</h4>
        <ul class="evidence-list">
          <li v-for="item in trial.evidence" :key="item.id">
            <span class="tag">{{ scopeLabel(item.scope) }}</span>
            {{ item.label || shortUrl(item.entryUrl) }} · 版本 {{ item.version || '未知' }} · {{ item.capturedAt }}
            <div class="muted">{{ item.note }}</div>
          </li>
        </ul>

        <h4>实际操作记录</h4>
        <ul class="evidence-list">
          <li v-for="(step, index) in trial.steps" :key="index">
            {{ step.at }} · {{ step.action }} — {{ step.detail }}
          </li>
        </ul>
      </article>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { listRows, saveRows } from '@/data/local-store'
import { runAction } from '@/api/local-service'
import type { ActionResult, EntryRow } from '@/data/types'
import {
  appendEvidence,
  canContinueWithExactOldVersion,
  closureById,
  completeTrial,
  listClosures,
  listTrials,
  markTrialPending,
  recordStep,
  reviewTrialSnapshot,
  setOldEntryUnavailable,
  startTrial,
  type StoredClosure,
  type TrialEvidence,
  type TrialRecord,
} from '@/prod/trials'
import { fetchArtifactSnapshot, verifyProductionClosure } from '@/prod/verifier'

const strategyRows = ref<EntryRow[]>([])
const cycleRows = ref<EntryRow[]>([])
const closures = ref<StoredClosure[]>([])
const trialRecords = ref<TrialRecord[]>([])
const selectedStrategyId = ref<number | null>(null)
const selectedClosureId = ref<string>('')
const selectedCycleId = ref<number>(1)
const selectedCycleFilter = ref<number | null>(null)
const flash = ref('')
const flashKind = ref<'ok' | 'bad'>('ok')
const reviewResult = ref<Record<string, ReturnType<typeof reviewTrialSnapshot> | null>>({})
const actionNotes = ref<Record<string, { ok: boolean; message: string } | undefined>>({})
const bCollected = ref<Record<string, boolean>>({})
const lateB = ref<Record<string, { target: string; reference: string; version: string } | undefined>>({})

const cycleOptions = computed(() =>
  cycleRows.value.map((row) => ({
    id: Number(row.id),
    label: `#${row.id} ${row['登记编号'] || ''} ${row['起始模块'] || ''} · ${row['循环路径'] || ''}`,
  })),
)

const filteredClosures = computed(() =>
  selectedCycleFilter.value === null
    ? closures.value
    : closures.value.filter((item) => item.cycleId === selectedCycleFilter.value),
)

const selectedStrategy = computed(() =>
  strategyRows.value.find((row) => Number(row.id) === selectedStrategyId.value) ?? null,
)
const selectedCycle = computed(() =>
  cycleOptions.value.find((item) => item.id === selectedCycleId.value) ?? null,
)
const selectedClosure = computed(() =>
  closures.value.find((item) => item.id === selectedClosureId.value) ?? null,
)
const strategyTrials = computed(() =>
  trialRecords.value.filter((trial) => trial.strategyId === selectedStrategyId.value),
)

const canStart = computed(() =>
  Boolean(
    selectedStrategy.value?.status === '已确认' &&
      selectedClosure.value?.ok &&
      selectedClosure.value.cycleId === selectedCycleId.value,
  ),
)

const blockMessage = computed(() => {
  if (!selectedStrategy.value) return '请先选中本策略下已确认的一条策略'
  if (selectedStrategy.value.status !== '已确认') return '所选策略尚未确认，不能调起真实生产试验'
  if (!closures.value.length) return '还没有已核实闭环，请先在循环依赖页核对生产入口'
  if (!selectedClosure.value) return '请选择一个已核实的生产闭环'
  if (selectedClosure.value.cycleId !== selectedCycleId.value) return '所选闭环与关联环不一致，请按同一环选择 A'
  if (!selectedClosure.value.ok) return '该闭环未核实，缺证项需单独待核，不能打开试验'
  if (selectedClosure.value.result.missing.length) return '闭环仍有缺证引用，不能打开试验'
  return ''
})

function refresh() {
  strategyRows.value = listRows('split')
  cycleRows.value = listRows('cycled')
  closures.value = listClosures()
  trialRecords.value = listTrials()
  if (selectedStrategyId.value === null && strategyRows.value.length) {
    const confirmed = strategyRows.value.find((row) => row.status === '已确认')
    if (confirmed) selectedStrategyId.value = Number(confirmed.id)
  }
  if (!selectedClosureId.value && closures.value.length) {
    const okClosure = closures.value.find((item) => item.ok)
    if (okClosure) selectedClosureId.value = okClosure.id
  }
}

function shortUrl(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return url
  }
}

function selectStrategy(row: EntryRow) {
  selectedStrategyId.value = Number(row.id)
}

function applyClosure(closure: StoredClosure) {
  if (!closure.ok) return
  selectedClosureId.value = closure.id
  selectedCycleId.value = closure.cycleId
}

function applyStrategyConfirmation(row: EntryRow): ActionResult {
  const outcome = runAction('split', Number(row.id), '确认策略')
  if (!outcome.ok) return outcome
  // runAction 已统一落盘；回读一次保证页面状态一致。
  const rows = listRows('split')
  if (rows.some((item) => Number(item.id) === Number(row.id))) saveRows('split', rows)
  return outcome
}

function showFlash(result: { ok: boolean; message: string }) {
  flashKind.value = result.ok ? 'ok' : 'bad'
  flash.value = result.message
}

function note(trial: TrialRecord, result: { ok: boolean; message: string }) {
  const next = { ...actionNotes.value }
  next[trial.id] = { ok: result.ok, message: result.message }
  actionNotes.value = next
}

function confirmStrategy(row: EntryRow) {
  const outcome = applyStrategyConfirmation(row)
  showFlash(outcome)
  refresh()
  if (outcome.ok) selectedStrategyId.value = Number(row.id)
}

function startRealTrial() {
  if (!selectedStrategy.value || !selectedClosure.value) return
  const closure = closureById(selectedClosure.value.id)
  if (!closure) {
    showFlash({ ok: false, message: '闭环存档已被移除，请重新核对' })
    return
  }
  const cycle = cycleOptions.value.find((item) => item.id === selectedCycleId.value)
  const outcome = startTrial({
    strategyId: Number(selectedStrategy.value.id),
    strategyName: String(selectedStrategy.value['策略名称'] || ''),
    cycleId: selectedCycleId.value,
    cycleNo: String(cycle?.label || selectedCycleId.value),
    entryUrl: closure.entryUrl,
    closure: closure.result,
    operatorNote: '经办人从拆分策略提交原试验的确认',
  })
  showFlash({ ok: outcome.ok, message: outcome.message })
  if (outcome.ok) refresh()
}

/** 实际进入生产试验：请求入口页面并确认标题可读取；这不是「点沿线」的替代。 */
async function enterTrial(trial: TrialRecord) {
  const page = await fetchArtifactSnapshot(trial.entryUrl, {
    isUnavailable: (url: string) => trial.oldEntryUnavailable && url.includes('/prod-samples/route-a/'),
  })
  if (!page.ok) {
    note(trial, { ok: false, message: `进入生产试验失败：${page.error}` })
    return
  }
  const doc = new DOMParser().parseFromString(page.text, 'text/html')
  const title = doc.querySelector('title')?.textContent?.trim() || ''
  const version = doc.querySelector('meta[name="artifact-version"]')?.getAttribute('content')?.trim() || ''
  if (version && trial.entryVersion && version !== trial.entryVersion) {
    note(trial, {
      ok: false,
      message: `当前入口已是另一版本 ${version}（原试验为 ${trial.entryVersion}），不能并入原试验；需按同版重新开始或留在同版待办`,
    })
    markTrialPending(trial.id, '原入口当前是另一版本，需按同版重新开始')
    refresh()
    return
  }
  appendEvidence(trial.id, {
    kind: 'closure',
    entryUrl: trial.entryUrl,
    version,
    label: '入口页面',
    hash: page.hash,
    capturedAt: new Date().toISOString(),
    scope: 'partial',
    confirmedSegments: [],
    missingSegments: [],
    note: '实际进入生产试验时加载的入口页面',
  })
  recordStep(trial.id, '进入生产试验', `实际加载入口页面，标题「${title}」`, '已进入试验')
  note(trial, { ok: true, message: `已进入生产试验：${title}` })
  refresh()
}

/** 只有在进入试验之后，才允许访问闭环上最后一个引用。 */
async function requestFinalSegment(trial: TrialRecord) {
  const edge = trial.baselineSnapshot.requiredSegments[trial.baselineSnapshot.requiredSegments.length - 1]
  if (!edge) {
    note(trial, { ok: false, message: '原试验没有可核对的最后一段引用' })
    return
  }
  if (trial.phase === '开始') {
    note(trial, { ok: false, message: '需先实际进入试验，才能访问环路上的最后一个引用' })
    return
  }
  const options = trial.oldEntryUnavailable ? { isUnavailable: (url: string) => url.includes('/prod-samples/route-a/') } : {}
  const node = await fetchArtifactSnapshot(edge.resolvedUrl, options)
  if (!node.ok) {
    appendEvidence(trial.id, {
      kind: 'closure',
      entryUrl: edge.resolvedUrl,
      version: '',
      label: edge.reference,
      hash: '',
      capturedAt: new Date().toISOString(),
      scope: 'partial',
      confirmedSegments: [],
      missingSegments: [edge.resolvedUrl],
      note: `最后一段请求失败：${node.error}`,
    })
    note(trial, { ok: false, message: `最后一段未取得：${node.error}` })
    refresh()
    return
  }
  const sameVersion = trial.entryVersion === node.version
  appendEvidence(trial.id, {
    kind: 'closure',
    entryUrl: edge.resolvedUrl,
    version: node.version,
    label: edge.reference,
    hash: node.hash,
    capturedAt: new Date().toISOString(),
    scope: sameVersion ? 'closed-loop' : 'foreign',
    confirmedSegments: sameVersion ? [`${edge.fromUrl} -> ${edge.resolvedUrl}`] : [],
    missingSegments: [],
    note: sameVersion ? '进入试验后取得的同版最后一段' : '最后一段属于另一版本，不并入原试验',
  })
  recordStep(trial.id, '请求最后一段', sameVersion ? '取得同版制品' : `取得另一版本 ${node.version}`, sameVersion ? '同版最后一段可取' : trial.phase)
  note(trial, {
    ok: sameVersion,
    message: sameVersion ? `已取得同版最后一段（${node.hash.slice(0, 12)}）` : `最后一段是另一版本 ${node.version}，已单列为 foreign`,
  })
  refresh()
}

/** 切换到另一发布入口采集 B；不改变当前选中的 A。 */
async function collectB(trial: TrialRecord) {
  const bUrl = new URL('/prod-samples/route-b/new/index.html', trial.entryUrl).href
  const nextB = { ...bCollected.value, [trial.id]: false }
  try {
    const response = await fetch(bUrl, { cache: 'no-store' })
    const text = await response.text()
    if (!response.ok) {
      note(trial, { ok: false, message: `B 入口请求失败：HTTP ${response.status}` })
      refresh()
      return
    }
    const doc = new DOMParser().parseFromString(text, 'text/html')
    const script = new URL(doc.querySelector('script[type="module"][src]')?.getAttribute('src') || '', bUrl).href
    const scriptResponse = await fetch(script, { cache: 'no-store' })
    const scriptText = await scriptResponse.text()
    const dynamic = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g
    let reference = ''
    let match: RegExpExecArray | null
    while ((match = dynamic.exec(scriptText))) {
      reference = match[1]
      break
    }
    nextB[trial.id] = true
    bCollected.value = nextB
    appendEvidence(trial.id, {
      kind: 'dynamic',
      entryUrl: bUrl,
      version: '',
      label: reference || script,
      hash: '',
      capturedAt: new Date().toISOString(),
      scope: 'partial',
      confirmedSegments: [],
      missingSegments: reference ? [] : [script],
      note: reference ? '已采集 B 的动态分片引用，但尚未取得响应' : 'B 入口没有动态分片引用',
    })
    recordStep(trial.id, '采集 B', `另一入口 ${bUrl}，动态引用 ${reference || '（无）'}`, 'B已采集')
    note(trial, { ok: true, message: `已切换到另一入口采集 B（${reference || '无动态引用'}），原试验仍使用 A` })
    refresh()
  } catch (error) {
    note(trial, { ok: false, message: error instanceof Error ? error.message : '采集 B 失败' })
  }
}

/** 正式结束前让 B 的迟到响应真正到达；按版本归属，绝不编入 A。 */
async function deliverBLate(trial: TrialRecord) {
  const bUrl = new URL('/prod-samples/route-b/new/index.html', trial.entryUrl).href
  const script = new URL('./entry.js', bUrl).href
  const chunk = new URL('./step1.js', script).href
  const node = await fetchArtifactSnapshot(chunk)
  if (!node.ok) {
    note(trial, { ok: false, message: `B 迟到响应请求失败：${node.error}` })
    return
  }
  const nextLate = { ...lateB.value }
  nextLate[trial.id] = { target: chunk, reference: './step1.js', version: node.version }
  lateB.value = nextLate
  // 迟到响应与原试验的入口版本不同：只能作为另一版本证据单列。
  const sameAsA = node.version === trial.entryVersion
  appendEvidence(trial.id, {
    kind: 'dynamic',
    entryUrl: chunk,
    version: node.version,
    label: './step1.js',
    hash: node.hash,
    capturedAt: new Date().toISOString(),
    scope: sameAsA ? 'partial' : 'foreign',
    confirmedSegments: [],
    missingSegments: [],
    note: sameAsA ? '迟到响应与 A 同版，但属于 B 的采集' : `迟到响应属于 ${node.version}，与 A 同名但不是同版，不编入原试验`,
  })
  recordStep(
    trial.id,
    'B 迟到响应',
    `${chunk}（${node.version}）已真正到达；原试验仍以 ${trial.entryVersion} 为确认范围`,
    'B迟到响应已到',
  )
  note(trial, { ok: true, message: `B 的同名引用已迟到到达（${node.version}），已单列，未编入 A` })
  refresh()
}

/** 关页前先让同版响应到达（由上一步完成），再把旧入口变成只剩首屏。 */
function closeOldEntry(trial: TrialRecord) {
  const hadFinal = trial.evidence.some((item) => item.kind === 'closure' && item.scope === 'closed-loop' && item.note.includes('最后一段'))
  if (!hadFinal) {
    note(trial, { ok: false, message: '关页前需先让这份同版响应真正到达（请求同版最后一段）' })
    return
  }
  setOldEntryUnavailable(trial.id, true)
  note(trial, { ok: true, message: '页面已关闭，旧入口地址只剩已打开的首屏' })
  refresh()
}

/** 重开原试验：先核对旧路径能否继续，再决定是否按同版重新开始。 */
async function reopenTrial(trial: TrialRecord) {
  const entry = trial.entryUrl
  const page = await fetchArtifactSnapshot(entry, {
    isUnavailable: (url: string) => url.includes('/prod-samples/route-a/'),
  })
  if (!page.ok) {
    note(trial, {
      ok: false,
      message: `重开失败：旧入口只剩已打开的首屏（${page.error}）。原试验需按同版处理：当前没有可采用的旧版内容就留在同版待办。`,
    })
    refresh()
    return
  }
  const doc = new DOMParser().parseFromString(page.text, 'text/html')
  const script = new URL(doc.querySelector('script[type="module"][src]')?.getAttribute('src') || '', entry).href
  const scriptNode = await fetchArtifactSnapshot(script, {
    isUnavailable: (url: string) => url.includes('/prod-samples/route-a/'),
  })
  const exact = canContinueWithExactOldVersion(trial, scriptNode.ok ? scriptNode.hash : null)
  if (exact.ok) {
    recordStep(trial.id, '重开原试验', `旧路径仍可取到确切旧版内容（${scriptNode.hash.slice(0, 12)}），继续试验`, trial.phase)
    note(trial, { ok: true, message: '重开后核到旧路径继续，内容指纹与当时一致' })
    refresh()
    return
  }
  recordStep(trial.id, '重开原试验', `旧路径当前内容不可采用：${exact.message}`, '同版待办')
  markTrialPending(trial.id, exact.message)
  note(trial, { ok: false, message: `原试验需按同版重新开始：${exact.message}` })
  refresh()
}

/** 查询当前是否还取得到同版旧内容（例如归档的旧版 A）。 */
async function checkOldContent(trial: TrialRecord) {
  const archived = new URL(`/prod-samples/archive/route-a/index.html`, trial.entryUrl).href
  const page = await fetchArtifactSnapshot(archived, {
    isUnavailable: (url: string) => url.includes('/prod-samples/route-a/'),
  })
  if (!page.ok) {
    note(trial, { ok: false, message: `本次没有可采用的旧版内容（${page.error}），只能留在同版待办` })
    return
  }
  const doc = new DOMParser().parseFromString(page.text, 'text/html')
  const script = new URL(doc.querySelector('script[type="module"][src]')?.getAttribute('src') || '', archived).href
  const scriptNode = await fetchArtifactSnapshot(script, {
    isUnavailable: (url: string) => url.includes('/prod-samples/route-a/'),
  })
  const exact = canContinueWithExactOldVersion(trial, scriptNode.ok ? scriptNode.hash : null)
  note(trial, { ok: exact.ok, message: exact.message })
}

/** 用当前另一入口的成功来「继续」原试验时必须被拦下。 */
async function tryOtherEntry(trial: TrialRecord) {
  const other = new URL('/prod-samples/route-b/new/index.html', trial.entryUrl).href
  const page = await fetchArtifactSnapshot(other)
  if (page.ok) {
    appendEvidence(trial.id, {
      kind: 'review',
      entryUrl: other,
      version: '',
      label: other,
      hash: page.hash,
      capturedAt: new Date().toISOString(),
      scope: 'foreign',
      confirmedSegments: [],
      missingSegments: [],
      note: '当前另一入口可访问，但它的成功不能证明原试验已完成',
    })
    markTrialPending(trial.id, '另一入口成功不构成原试验完成依据')
    note(trial, {
      ok: false,
      message: '当前另一入口确实可取到页面，但原试验仍留在同版待办；不能据此显示旧试验已完成',
    })
    refresh()
    return
  }
  note(trial, { ok: false, message: `另一入口不可用：${page.error}；原试验留在同版待办` })
}

async function continueWithArchivedVersion(trial: TrialRecord) {
  await checkOldContent(trial)
  const outcome = actionNotes.value[trial.id]
  if (outcome?.ok) {
    // 用归档旧版做一次实际重新核对；结果单独列为 review，不改写当时确认范围。
    const archivedEntry = new URL('/prod-samples/archive/route-a/index.html', trial.entryUrl).href
    const fresh = await verifyProductionClosure(archivedEntry)
    appendEvidence(trial.id, {
      kind: 'review',
      entryUrl: archivedEntry,
      version: fresh.entryVersion,
      label: fresh.entryScriptUrl,
      hash: fresh.nodes.find((node) => node.url === fresh.entryScriptUrl)?.hash ?? '',
      capturedAt: fresh.capturedAt,
      scope: 'review',
      confirmedSegments: fresh.requiredSegments.map((edge) => `${edge.fromUrl} -> ${edge.resolvedUrl}`),
      missingSegments: fresh.missing.map((item) => item.resolvedUrl),
      note: fresh.ok
        ? '用确切旧版内容实际重新核对，结果单独记录，不改写原确认范围'
        : `重新核对未通过：${fresh.reason}`,
    })
    recordStep(trial.id, '继续原试验', '查到确切旧版内容，按同版继续', '同版最后一段可取')
    note(trial, {
      ok: fresh.ok,
      message: fresh.ok
        ? '已按确切旧版内容继续原试验；重新核对结果单独记录'
        : `旧版内容可读取但重新核对未通过：${fresh.reason}`,
    })
    refresh()
  }
}

function actionNoteOf(id: string) {
  return actionNotes.value[id] ?? null
}

function reviewTrial(trial: TrialRecord) {
  const next = { ...reviewResult.value }
  next[trial.id] = reviewTrialSnapshot(trial)
  reviewResult.value = next
}

/**
 * 按同版完成：必须核对原试验自己的入口当前仍能核实；另一入口的成功不算。
 */
async function finishTrial(trial: TrialRecord) {
  const page = await fetchArtifactSnapshot(trial.entryUrl, {
    isUnavailable: (url: string) => trial.oldEntryUnavailable && url.includes('/prod-samples/route-a/'),
  })
  const ownEntryCurrentlyVerified = page.ok && Boolean(trial.baselineSnapshot.entryVersion)
  // 原入口失效时，只有查到「同版旧内容」并单独重新核对通过，才允许完成。
  // 对照 B 的复核（另一版本）不算，避免用别的入口成功把原试验显示成已完成。
  const exactOldVerified = trial.evidence.some(
    (item) =>
      item.kind === 'review' &&
      item.version === trial.entryVersion &&
      item.confirmedSegments.length > 0,
  )
  const outcome = completeTrial(
    trial.id,
    ownEntryCurrentlyVerified || exactOldVerified,
    ownEntryCurrentlyVerified ? '原入口当前核实通过，按同版完成' : '按确切旧版内容重新核对通过，按同版完成',
  )
  note(trial, { ok: outcome.ok, message: outcome.message })
  refresh()
}

function markPending(trial: TrialRecord) {
  markTrialPending(trial.id, '经办人留在同版待办，等待确切旧版内容')
  note(trial, { ok: false, message: '已留在同版待办' })
  refresh()
}

function continuedViaArchive(trial: TrialRecord): boolean {
  return trial.evidence.some(
    (item) => item.kind === 'review' && item.version === trial.entryVersion && item.confirmedSegments.length > 0,
  )
}

/**
 * 对照真正取到 B 的闭环：只作为独立复核证据，原试验当时确认的范围保持不变。
 */
async function compareWithB(trial: TrialRecord) {
  const bUrl = new URL('/prod-samples/route-b/new/index.html', trial.entryUrl).href
  const fresh = await verifyProductionClosure(bUrl)
  appendEvidence(trial.id, {
    kind: 'review',
    entryUrl: bUrl,
    version: fresh.entryVersion,
    label: fresh.entryScriptUrl,
    hash: fresh.nodes.find((node) => node.url === fresh.entryScriptUrl)?.hash ?? '',
    capturedAt: fresh.capturedAt,
    scope: 'review',
    confirmedSegments: fresh.requiredSegments.map((edge) => `${edge.fromUrl} -> ${edge.resolvedUrl}`),
    missingSegments: fresh.missing.map((item) => item.resolvedUrl),
    note: fresh.ok
      ? `对照真正取到 B 的闭环（${fresh.entryVersion}）：结果单独记录，与 A 原确认范围分开`
      : `对照 B 的闭环未通过：${fresh.reason}`,
  })
  recordStep(trial.id, '对照 B', `B 闭环重新核对${fresh.ok ? '通过' : '未通过'}，结果与原确认范围分开`)
  note(trial, {
    ok: fresh.ok,
    message: fresh.ok
      ? 'B 的闭环已实际取到并单独记录；A 原试验的确认范围不变'
      : `B 的闭环未通过：${fresh.reason}`,
  })
  refresh()
}

function scopeLabel(scope: TrialEvidence['scope']): string {
  if (scope === 'closed-loop') return '原确认闭环'
  if (scope === 'foreign') return '另一版本（不编入）'
  if (scope === 'review') return '事后复核'
  return '同版部分'
}

onMounted(refresh)
</script>
