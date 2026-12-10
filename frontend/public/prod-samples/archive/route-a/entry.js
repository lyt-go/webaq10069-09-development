import { describeStep1 } from './step1.js'

export const ARTIFACT_VERSION = 'route-a/old'

export function renderRouteA(container) {
  const list = document.createElement('ol')
  const rows = [
    ['北坡', 116, 238],
    ['山脊', 238, 351],
    ['东谷', 351, 127],
  ]
  for (const [name, start, finish] of rows) {
    const row = document.createElement('li')
    row.textContent = `${name}：${start} 至 ${finish} 米（${describeStep1()}）`
    list.append(row)
  }
  container.replaceChildren(list)
}

document.querySelector('#open')?.addEventListener('click', () => {
  renderRouteA(document.querySelector('#profile'))
})
