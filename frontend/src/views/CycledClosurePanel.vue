<template>
  <section class="page" data-module="cycled">
    <header class="page-head">
      <div>
        <h2>循环依赖</h2>
        <p class="page-desc">
          从真实生产入口发出请求，沿 import / 动态 import 逐段取回制品；每一段都能在同版制品中核实并回到入口脚本，才算已核实闭环。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="verify-closure" type="button" :disabled="verifying" @click="verifySelected">
          {{ verifying ? '核对中…' : '核对生产闭环' }}
        </button>
        <button class="btn" data-testid="refresh-trial" type="button" @click="refreshTrials">刷新试验</button>
      </div>
    </header>

    <form class="filter-bar" data-testid="closure-form" @submit.prevent="verifySelected">
      <label class="filter-item closure-field">
        <span>入口地址</span>
        <input
          v-model="entryUrl"
          data-testid="closure-entry-url"
          placeholder="/prod-samples/route-a/index.html"
        />
      </label>
      <label class="filter-item closure-field">
        <span>关联环</span>
        <select v-model="cycleId" data-testid="closure-cycle">
          <option v-for="cycle in cycleOptions" :key="cycle.id" :value="cycle.id">
            {{ cycle.label }}
          </option>
        </select>
      </label>
      <label class="filter-item closure-field">
        <span>演练：失效地址（逗号分隔）</span>
        <input
          v-model="unavailableText"
          data-testid="closure-unavailable"
          placeholder="留空表示照实际请求核对"
        />
      </label>
      <button class="btn" data-testid="closure-verify" type="submit" :disabled="verifying">从入口核对</button>
    </form>

    <p v-if="errorMessage" class="error-text" data-testid="closure-error">{{ errorMessage }}</p>

    <p v-if="savedMessage" class="hint-text" data-testid="closure-saved">{{ savedMessage }}</p>
    <p v-if="storedCount" class="muted" data-testid="closure-stored-count">本环已存档 {{ storedCount }} 份闭环（含未核实）</p>

    <article v-if="result" class="closure-panel" data-testid="closure-result" :data-ok="result.ok ? 'true' : 'false'">
      <header class="closure-head">
        <div>
          <span class="closure-badge" :class="result.ok ? 'badge-ok' : 'badge-warn'">
            {{ result.ok ? '已核实闭环' : '未核实闭环' }}
          </span>
          <strong data-testid="closure-reason">{{ result.reason }}</strong>
        </div>
        <div class="closure-title">
          <span>入口标题：{{ result.title || '（无）' }}</span>
          <span data-testid="closure-version">入口版本：{{ result.entryVersion || '（无）' }}</span>
        </div>
      </header>
      <div class="row trial-links;">
        <a v-if="result.ok" class="btn primary" data-testid="open-trial-page" :href="result.entryUrl" target="_blank" rel="noopener">打开生产试验入口（A）</a>
        <a class="btn" data-testid="open-atlas-sample" :href="sampleHref" target="_blank" rel="noopener">打开生产构建图册样例</a>
        <span class="muted">闭环存档后，可在拆分策略页选为已确认的环 A。</span>
      </div>

      <ol class="closure-path" data-testid="closure-path">
        <li v-for="(url, index) in result.closurePath" :key="url + index">
          <code>{{ shortUrl(url) }}</code>
          <span v-if="index === result.closurePath.length - 1" class="path-tag">回到起点</span>
          <span v-else-if="index === 0" class="path-tag">入口脚本</span>
        </li>
      </ol>

      <h4>已核到的引用段</h4>
      <table class="data-table mini">
        <thead><tr><th>从</th><th>引用</th><th>到</th><th>版本</th><th>结果</th></tr></thead>
        <tbody>
          <tr v-for="edge in result.requiredSegments" :key="edge.fromUrl + edge.resolvedUrl" :data-testid="`segment-${edge.resolvedUrl}`">
            <td>{{ shortUrl(edge.fromUrl) }}</td>
            <td><code>{{ edge.reference }}</code></td>
            <td>{{ shortUrl(edge.resolvedUrl) }}</td>
            <td>{{ nodeFor(result, edge.resolvedUrl)?.version || '—' }}</td>
            <td>{{ nodeFor(result, edge.resolvedUrl)?.ok ? '已取得同版制品' : '缺失' }}</td>
          </tr>
          <tr v-if="!result.requiredSegments.length">
            <td colspan="5" class="empty-state">尚未取得任何引用段</td>
          </tr>
        </tbody>
      </table>

      <h4 v-if="result.missing.length" class="missing-title">缺证项（缺哪条引用）</h4>
      <ul v-if="result.missing.length" class="missing-list" data-testid="closure-missing">
        <li v-for="item in result.missing" :key="item.resolvedUrl + item.reference">
          从 <code>{{ item.fromLabel }}</code> 的引用 <code>{{ item.reference }}</code>
          请求 <code>{{ shortUrl(item.resolvedUrl) }}</code> 失败：{{ item.reason }}
          <span v-if="item.dynamic">（动态分片）</span>
        </li>
      </ul>

      <h4 v-if="result.versionMismatches.length" class="missing-title">另一版本制品（不能并入同版闭环）</h4>
      <ul v-if="result.versionMismatches.length" class="missing-list" data-testid="closure-foreign">
        <li v-for="item in result.versionMismatches" :key="item.resolvedUrl">
          <code>{{ shortUrl(item.resolvedUrl) }}</code>：{{ item.reason }}
        </li>
      </ul>
    </article>

    <details class="closure-artifacts" v-if="result">
      <summary>实际取得的制品快照（{{ result.nodes.filter(n => n.ok).length }} 份）</summary>
      <table class="data-table mini">
        <thead><tr><th>地址</th><th>类型</th><th>版本</th><th>SHA-256</th><th>字节</th><th>来自哪条引用</th></tr></thead>
        <tbody>
          <tr v-for="node in result.nodes" :key="node.url">
            <td><code>{{ shortUrl(node.url) }}</code></td>
            <td>{{ node.kind }}</td>
            <td>{{ node.version || '—' }}</td>
            <td><code>{{ shortHash(node.hash) }}</code></td>
            <td>{{ node.bytes }}</td>
            <td>{{ node.reference ? shortUrl(node.url) + ' ← ' + node.reference : '入口地址' }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { shortHash, verifyProductionClosure, type ClosureResult } from '@/prod/verifier'
import { closuresForCycle, saveClosure } from '@/prod/trials'

const entryUrl = ref(new URL('/prod-samples/route-a/index.html', window.location.href).href)
const cycleId = ref<number>(1)
const unavailableText = ref('')
const verifying = ref(false)
const result = ref<ClosureResult | null>(null)
const errorMessage = ref('')

const cycles = ref<EntryRow[]>([])
const savedMessage = ref('')
const storedCount = ref(0)

const sampleHref = computed(() => entryUrl.value.trim() || '/prod-samples/route-a/index.html')



const cycleOptions = computed(() =>
  cycles.value.map((row) => ({
    id: Number(row.id),
    label: `#${row.id} ${row['登记编号'] || ''} ${row['起始模块'] || ''} · ${row['循环路径'] || ''}`,
  })),
)

function refreshTrials() {
  cycles.value = listRows('cycled')
}

function unavailableList(): string[] {
  // 演练用的失效地址按绝对地址前缀换算，避免同一份制品在不同托管路径下误判。
  return unavailableText.value
    .split(/[,，;；\s]+/)
    .filter(Boolean)
    .map((value) => (value.startsWith('/') ? new URL(value, window.location.href).href : value))
}

async function verifySelected() {
  if (verifying.value) return
  verifying.value = true
  errorMessage.value = ''
  try {
    const entries = unavailableList()
    const target = entryUrl.value.trim()
    const resolved = target.startsWith('/') ? new URL(target, window.location.href).href : target
    const payload = await verifyProductionClosure(resolved || new URL('/', window.location.href).href, {
      isUnavailable: (url) => entries.some((entry) => url.includes(entry)),
    })
    result.value = payload
    const cycle = cycleOptions.value.find((item) => item.id === cycleId.value)
    saveClosure(payload, cycleId.value, cycle?.label || String(cycleId.value))
    savedMessage.value = payload.ok
      ? `已存档为环 ${cycleId.value} 的已核实闭环，可在拆分策略页调用`
      : `已存档到缺证待核清单：${payload.reason}`
    storedCount.value = closuresForCycle(cycleId.value).length
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '核对失败'
  } finally {
    verifying.value = false
  }
}

function shortUrl(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return url
  }
}

function nodeFor(payload: ClosureResult, url: string) {
  return payload.nodes.find((node) => node.url === url)
}

onMounted(refreshTrials)
</script>
