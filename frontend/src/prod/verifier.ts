// 生产制品核对：从入口地址发出真实请求，沿 import / 动态 import 引用逐段取回制品，
// 只有每一段都能在同版制品中核实、并且静态引用链最终回到入口脚本，才算「已核实闭环」。

export type ArtifactNode = {
  url: string
  /** 入口页面 / 入口脚本 / 静态引用 / 动态分片 */
  kind: 'page' | 'entry' | 'static' | 'dynamic'
  /** 从哪个制品里的哪条引用请求到它；入口自己为 null */
  fromUrl: string | null
  reference: string | null
  dynamic: boolean
  ok: boolean
  status: number | 'network-error'
  error: string
  version: string
  versionMatches: boolean
  hash: string
  bytes: number
  /** 取证时的制品全文快照。用于关页后复查当时闭环，不依赖当前地址。 */
  text: string
  title?: string
}

export type MissingReference = {
  fromUrl: string | null
  fromLabel: string
  reference: string
  resolvedUrl: string
  dynamic: boolean
  reason: string
}

export type ClosureEdge = {
  fromUrl: string
  reference: string
  resolvedUrl: string
  dynamic: boolean
}

export type ClosureResult = {
  entryUrl: string
  entryScriptUrl: string
  entryVersion: string
  title: string
  pageOk: boolean
  /** 路径每一段（含最终回到入口脚本的那一段） */
  pathEdges: ClosureEdge[]
  closurePath: string[]
  nodes: ArtifactNode[]
  missing: MissingReference[]
  versionMismatches: MissingReference[]
  /** 构成闭环的所有需要核实的引用段 */
  requiredSegments: ClosureEdge[]
  ok: boolean
  reason: string
  capturedAt: string
}

export type VerifyOptions = {
  /** 演练或真实故障下，某些地址已经不可请求（例如旧入口只剩已打开的首屏）。 */
  isUnavailable?: (url: string) => boolean
}

const VERSION_RE = /(?:export\s+)?const\s+ARTIFACT_VERSION\s*=\s*['"]([^'"]+)['"]/
const STATIC_FROM_RE = /\b(?:import|export)\s+(?:type\s+)?[^'"();]*?\bfrom\s*['"]([^'"]+)['"]/g
const STATIC_BARE_RE = /\bimport\s*['"]([^'"]+)['"]/g
const DYNAMIC_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g

function cleanReference(value: string): string {
  return value.trim()
}

export function artifactVersionOf(text: string): string {
  const match = VERSION_RE.exec(text)
  return match?.[1] ?? ''
}

function referencesInScript(text: string): { reference: string; dynamic: boolean }[] {
  const found = new Map<string, boolean>()
  const remember = (reference: string, dynamic: boolean) => {
    const key = cleanReference(reference)
    if (!key) return
    // 同一路径同时出现静态与动态时，按静态引用处理。
    found.set(key, found.get(key) === false ? false : dynamic)
  }
  for (const match of text.matchAll(STATIC_FROM_RE)) remember(match[1], false)
  for (const match of text.matchAll(STATIC_BARE_RE)) remember(match[1], false)
  for (const match of text.matchAll(DYNAMIC_RE)) remember(match[1], true)
  return [...found.entries()].map(([reference, dynamic]) => ({ reference, dynamic }))
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  if (!globalThis.crypto?.subtle) {
    // 没有 SubtleCrypto 的降级路径：仍然给出确定性指纹，避免核对中断。
    let hash = 0
    for (let i = 0; i < bytes.length; i++) hash = (hash * 31 + bytes[i]) >>> 0
    return `fallback-${hash.toString(16)}`
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

type PageInfo = {
  title: string
  version: string
  scripts: string[]
  preloads: string[]
}

function parsePage(html: string, pageUrl: string): PageInfo {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const title = doc.querySelector('title')?.textContent?.trim() ?? ''
  const version = doc.querySelector('meta[name="artifact-version"]')?.getAttribute('content')?.trim() ?? ''
  const scripts = [...doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')]
    .map((script) => new URL(script.getAttribute('src') ?? '', pageUrl).href)
  const preloads = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"][href]')]
    .map((link) => new URL(link.getAttribute('href') ?? '', pageUrl).href)
  return { title, version, scripts, preloads }
}

async function fetchArtifact(
  url: string,
  meta: { kind: ArtifactNode['kind']; fromUrl: string | null; reference: string | null; dynamic: boolean },
  options: VerifyOptions = {},
): Promise<ArtifactNode> {
  const run = async (): Promise<ArtifactNode> => {
    if (options.isUnavailable?.(url)) {
      return {
        url,
        kind: meta.kind,
        fromUrl: meta.fromUrl,
        reference: meta.reference,
        dynamic: meta.dynamic,
        ok: false,
        status: 'network-error',
        error: '地址已失效（演练：旧入口只剩已打开的首屏）',
        version: '',
        versionMatches: false,
        hash: '',
        bytes: 0,
        text: '',
      }
    }
    try {
      const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' })
      const text = await response.text()
      const contentType = (response.headers.get('content-type') || '').toLowerCase()
      // SPA 回退会让缺失的脚本以 200 返回 index.html；这类响应不能算「取得制品」。
      const expectsDocument = meta.kind === 'page'
      const servedFallback = !expectsDocument && text.includes('<!doctype html') && text.includes('<html')
      if (servedFallback) {
        return {
          url,
          kind: meta.kind,
          fromUrl: meta.fromUrl,
          reference: meta.reference,
          dynamic: meta.dynamic,
          ok: false,
          status: response.ok ? response.status : 'network-error',
          error: '服务器回退成 HTML 页面，没有返回脚本',
          version: '',
          versionMatches: false,
          hash: await sha256(text),
          bytes: new TextEncoder().encode(text).length,
          text,
        }
      }
      if (contentType.startsWith('text/html') && !expectsDocument) {
        return {
          url,
          kind: meta.kind,
          fromUrl: meta.fromUrl,
          reference: meta.reference,
          dynamic: meta.dynamic,
          ok: false,
          status: response.status,
          error: '请求到的内容类型是 HTML，不是期望的制品',
          version: '',
          versionMatches: false,
          hash: await sha256(text),
          bytes: new TextEncoder().encode(text).length,
          text,
        }
      }
      const version = artifactVersionOf(text)
      const base: ArtifactNode = {
        url,
        kind: meta.kind,
        fromUrl: meta.fromUrl,
        reference: meta.reference,
        dynamic: meta.dynamic,
        ok: response.ok,
        status: response.status,
        error: response.ok ? '' : `HTTP ${response.status}`,
        version,
        versionMatches: false,
        hash: await sha256(text),
        bytes: new TextEncoder().encode(text).length,
        text,
      }
      if (!response.ok) {
        base.error = `HTTP ${response.status}`
        return base
      }
      // 只有入口页面才按 HTML 解析；入口脚本要保留脚本自身的版本标识。
      const page = meta.kind === 'page' ? parsePage(text, url) : null
      if (page) {
        base.title = page.title
        base.version = page.version
      }
      return base
    } catch (error) {
      return {
        url,
        kind: meta.kind,
        fromUrl: meta.fromUrl,
        reference: meta.reference,
        dynamic: meta.dynamic,
        ok: false,
        status: 'network-error',
        error: error instanceof Error ? error.message : '请求失败',
        version: '',
        versionMatches: false,
        hash: '',
        bytes: 0,
        text: '',
      }
    }
  }
  return run()
}

function labelOf(url: string | null): string {
  if (!url) return '入口地址'
  try {
    const parsed = new URL(url)
    return parsed.pathname.split('/').filter(Boolean).pop() ?? parsed.pathname
  } catch {
    return url
  }
}

/**
 * 从真实生产入口开始核对。
 * - 页面与入口脚本都必须可达；
 * - 静态引用链要能回到入口脚本；
 * - 闭环上的每一段都取到同版制品（版本标识一致）；
 * - 任何脚本请求失败都会落到 missing 里并说明缺哪条引用。
 */
export async function verifyProductionClosure(entryUrl: string, options: VerifyOptions = {}): Promise<ClosureResult> {
  const capturedAt = new Date().toISOString()
  const page = await fetchArtifact(entryUrl, { kind: 'page', fromUrl: null, reference: null, dynamic: false }, options)
  const nodes: ArtifactNode[] = [page]
  const missing: MissingReference[] = []
  const versionMismatches: MissingReference[] = []
  const edges: ClosureEdge[] = []
  const pageOk = page.ok
  const title = page.title ?? ''

  if (!page.ok) {
    return {
      entryUrl,
      entryScriptUrl: '',
      entryVersion: page.version,
      title,
      pageOk: false,
      pathEdges: [],
      closurePath: [],
      nodes,
      missing: [{
        fromUrl: null,
        fromLabel: '入口地址',
        reference: entryUrl,
        resolvedUrl: entryUrl,
        dynamic: false,
        reason: page.error || '入口页面不可达',
      }],
      versionMismatches,
      requiredSegments: [],
      ok: false,
      reason: '入口页面请求失败，无法核对闭环',
      capturedAt,
    }
  }

  const entryVersion = page.version
  const info = parsePage(page.text, entryUrl)
  const entryScriptUrl = info.scripts[0] ?? ''

  if (!entryScriptUrl) {
    return {
      entryUrl,
      entryScriptUrl: '',
      entryVersion,
      title,
      pageOk,
      pathEdges: [],
      closurePath: [],
      nodes,
      missing: [{
        fromUrl: entryUrl,
        fromLabel: labelOf(entryUrl),
        reference: '<script type="module" src>',
        resolvedUrl: entryUrl,
        dynamic: false,
        reason: '入口页面没有声明 module 入口脚本',
      }],
      versionMismatches,
      requiredSegments: [],
      ok: false,
      reason: '入口页面没有可核对的脚本入口',
      capturedAt,
    }
  }

  const visited = new Map<string, ArtifactNode>()
  const parents = new Map<string, { fromUrl: string; reference: string; dynamic: boolean }>()
  const queue: { url: string; kind: ArtifactNode['kind']; fromUrl: string | null; reference: string | null; dynamic: boolean }[] = []
  const queued = new Set<string>()
  const closureSource = new Set<string>()
  let closureEdge: ClosureEdge | null = null

  const enqueue = (item: { url: string; kind: ArtifactNode['kind']; fromUrl: string | null; reference: string | null; dynamic: boolean }) => {
    if (visited.has(item.url) || queued.has(item.url)) return
    queue.push(item)
    queued.add(item.url)
    if (item.fromUrl) {
      parents.set(item.url, { fromUrl: item.fromUrl, reference: item.reference ?? '', dynamic: item.dynamic })
    }
  }

  for (const script of info.scripts) {
    enqueue({ url: script, kind: script === entryScriptUrl ? 'entry' : 'static', fromUrl: entryUrl, reference: '页面 module 入口', dynamic: false })
  }
  for (const preload of info.preloads) {
    enqueue({ url: preload, kind: 'static', fromUrl: entryUrl, reference: 'modulepreload', dynamic: false })
  }

  while (queue.length) {
    const item = queue.shift()!
    if (visited.has(item.url)) continue
    const node = await fetchArtifact(item.url, {
      kind: item.kind,
      fromUrl: item.fromUrl,
      reference: item.reference,
      dynamic: item.dynamic,
    }, options)
    visited.set(item.url, node)
    nodes.push(node)

    if (!node.ok) {
      missing.push({
        fromUrl: item.fromUrl,
        fromLabel: labelOf(item.fromUrl),
        reference: item.reference ?? '',
        resolvedUrl: item.url,
        dynamic: item.dynamic,
        reason: node.error || '请求失败',
      })
      continue
    }

    if (item.url !== entryScriptUrl && node.version && entryVersion && node.version !== entryVersion) {
      versionMismatches.push({
        fromUrl: item.fromUrl,
        fromLabel: labelOf(item.fromUrl),
        reference: item.reference ?? '',
        resolvedUrl: item.url,
        dynamic: item.dynamic,
        reason: `制品版本 ${node.version} 与入口版本 ${entryVersion} 不一致`,
      })
      // 另一版本的制品可以留作证据，但不能继续并入同版闭环的取证。
      continue
    }

    // 入口页面只负责找到入口脚本；页面自身的引用不算闭环段。
    if (item.kind === 'page') continue

    for (const ref of referencesInScript(node.text)) {
      let resolved: string
      try {
        resolved = new URL(ref.reference, item.url).href
      } catch {
        continue
      }
      if (!/\.(js|mjs|ts|tsx|jsx|vue|css)$/.test(new URL(resolved).pathname)) continue
      // 回到入口脚本 = 闭环的最后一段。
      if (resolved === entryScriptUrl) {
        if (!closureEdge) {
          closureEdge = { fromUrl: item.url, reference: ref.reference, resolvedUrl: resolved, dynamic: ref.dynamic }
          closureSource.add(item.url)
        }
        continue
      }
      if (visited.has(resolved)) continue
      enqueue({
        url: resolved,
        kind: ref.dynamic ? 'dynamic' : 'static',
        fromUrl: item.url,
        reference: ref.reference,
        dynamic: ref.dynamic,
      })
    }
  }

  // 闭环路径：从「回到入口脚本」的那个制品沿 parent 走回入口脚本。
  const closurePath: string[] = []
  if (closureEdge) {
    let cursor: string | null = closureEdge.fromUrl
    while (cursor) {
      closurePath.unshift(cursor)
      const parent = parents.get(cursor)
      if (!parent || parent.fromUrl === entryUrl) break
      cursor = parent.fromUrl
    }
    if (closurePath[0] !== entryScriptUrl) closurePath.unshift(entryScriptUrl)
    closurePath.push(entryScriptUrl)
  }

  const pathEdges: ClosureEdge[] = []
  for (let i = 0; i < closurePath.length - 1; i++) {
    const fromUrl = closurePath[i]
    const toUrl = closurePath[i + 1]
    if (closureEdge && closureEdge.fromUrl === fromUrl && closureEdge.resolvedUrl === toUrl) {
      pathEdges.push(closureEdge)
      continue
    }
    // 中间段用实际出现过的引用文本，而不是按路径猜测。
    const parent = parents.get(toUrl)
    if (parent && parent.fromUrl === fromUrl) {
      pathEdges.push({
        fromUrl,
        reference: parent.reference,
        resolvedUrl: toUrl,
        dynamic: parent.dynamic,
      })
    }
  }

  const byUrl = new Map(nodes.map((node) => [node.url, node]))
  const hasAllSegments = pathEdges.length > 0
  const segmentsVerified = pathEdges.every((edge) => byUrl.get(edge.fromUrl)?.ok === true && byUrl.get(edge.resolvedUrl)?.ok === true)
  const versionsVerified = closurePath.length > 0 && closurePath.every((url) => {
    if (!entryVersion) return false
    return byUrl.get(url)?.version === entryVersion
  })
  const hasClosure = closurePath.length >= 2 && closurePath[0] === entryScriptUrl && closurePath[closurePath.length - 1] === entryScriptUrl

  const ok = pageOk && hasAllSegments && segmentsVerified && versionsVerified && hasClosure
  let reason = ''
  if (ok) {
    reason = `闭环 ${pathEdges.length} 条引用段均在同版制品中核实，并回到入口脚本（路径 ${closurePath.length} 个节点）`
  } else if (missing.length) {
    reason = `有 ${missing.length} 条引用请求失败，缺证项待核`
  } else if (!entryVersion) {
    reason = '入口制品没有版本标识，无法确认同版闭环'
  } else if (!hasClosure) {
    reason = '静态引用未回到入口脚本，未形成闭环'
  } else if (versionMismatches.length) {
    reason = '闭环中存在另一版本制品，不能并入同版闭环'
  } else if (!segmentsVerified) {
    reason = '闭环的某些段未取到制品'
  } else {
    reason = '未满足同版闭环条件'
  }

  return {
    entryUrl,
    entryScriptUrl,
    entryVersion,
    title,
    pageOk,
    pathEdges,
    closurePath,
    nodes,
    missing,
    versionMismatches,
    requiredSegments: pathEdges,
    ok,
    reason,
    capturedAt,
  }
}

export function nodeFor(result: ClosureResult, url: string): ArtifactNode | undefined {
  return result.nodes.find((node) => node.url === url)
}

export function shortHash(hash: string): string {
  return hash ? hash.slice(0, 12) : '—'
}


export type SnapshotReview = {
  ok: boolean
  reason: string
  verifiedSegments: ClosureEdge[]
  missingSegments: MissingReference[]
  foreignSegments: MissingReference[]
}

/**
 * 只用当时保存的制品快照复查闭环：不改写当时事实，也不依赖当前地址是否还能请求。
 */
export function reviewClosureFromSnapshots(result: ClosureResult): SnapshotReview {
  const byUrl = new Map(result.nodes.map((node) => [node.url, node]))
  const verifiedSegments: ClosureEdge[] = []
  const missingSegments: MissingReference[] = []
  const foreignSegments: MissingReference[] = []

  const entryNode = byUrl.get(result.entryScriptUrl)
  if (!entryNode || !entryNode.ok) {
    return {
      ok: false,
      reason: '当时没有取得入口脚本快照，无法复查',
      verifiedSegments,
      missingSegments: [{
        fromUrl: null,
        fromLabel: '入口地址',
        reference: result.entryScriptUrl || result.entryUrl,
        resolvedUrl: result.entryScriptUrl || result.entryUrl,
        dynamic: false,
        reason: entryNode?.error || '入口脚本快照缺失',
      }],
      foreignSegments,
    }
  }

  for (const edge of result.requiredSegments) {
    const from = byUrl.get(edge.fromUrl)
    const to = byUrl.get(edge.resolvedUrl)
    if (!from?.ok || !to?.ok) {
      missingSegments.push({
        fromUrl: edge.fromUrl,
        fromLabel: labelOf(edge.fromUrl),
        reference: edge.reference,
        resolvedUrl: edge.resolvedUrl,
        dynamic: edge.dynamic,
        reason: !from?.ok ? (from?.error || '来源制品快照缺失') : (to?.error || '目标制品快照缺失'),
      })
      continue
    }
    if (result.entryVersion && to.version !== result.entryVersion) {
      foreignSegments.push({
        fromUrl: edge.fromUrl,
        fromLabel: labelOf(edge.fromUrl),
        reference: edge.reference,
        resolvedUrl: edge.resolvedUrl,
        dynamic: edge.dynamic,
        reason: `快照版本 ${to.version || '未知'} 与入口版本 ${result.entryVersion} 不一致`,
      })
      continue
    }
    // 用快照正文重新核实这条引用确实写在来源制品里。
    const referencePresent = referencesInScript(from.text).some((ref) => {
      try {
        return new URL(ref.reference, from.url).href === edge.resolvedUrl
      } catch {
        return false
      }
    })
    if (!referencePresent) {
      missingSegments.push({
        fromUrl: edge.fromUrl,
        fromLabel: labelOf(edge.fromUrl),
        reference: edge.reference,
        resolvedUrl: edge.resolvedUrl,
        dynamic: edge.dynamic,
        reason: '来源制品快照中没有这条引用',
      })
      continue
    }
    verifiedSegments.push(edge)
  }

  const lastEdgeToEntry = result.requiredSegments.some((edge) => edge.resolvedUrl === result.entryScriptUrl)
  const pathClosed = result.closurePath.length >= 2
    && result.closurePath[0] === result.entryScriptUrl
    && result.closurePath[result.closurePath.length - 1] === result.entryScriptUrl
    && lastEdgeToEntry
  const ok = result.pageOk && pathClosed && missingSegments.length === 0 && foreignSegments.length === 0

  return {
    ok,
    reason: ok
      ? `当时保存的 ${verifiedSegments.length} 段快照均在同版制品中可核实并回到入口脚本`
      : (missingSegments.length
        ? `当时快照仍有 ${missingSegments.length} 段缺证`
        : '当时快照未能形成同版闭环'),
    verifiedSegments,
    missingSegments,
    foreignSegments,
  }
}

/** 单独取一份制品（用于「按确切旧版继续」时核对内容指纹）。 */
export async function fetchArtifactSnapshot(url: string, options: VerifyOptions = {}): Promise<ArtifactNode> {
  const path = (() => {
    try {
      return new URL(url).pathname
    } catch {
      return url
    }
  })()
  const kind: ArtifactNode['kind'] = path.endsWith('.html') || path.endsWith('/') ? 'page' : 'static'
  return fetchArtifact(url, { kind, fromUrl: null, reference: null, dynamic: false }, options)
}
