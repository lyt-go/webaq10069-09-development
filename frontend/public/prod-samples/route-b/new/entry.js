export const ARTIFACT_VERSION = 'route-b/new'

async function renderRouteB(container) {
  const list = document.createElement('ol')
  const chunk = await new Promise((resolve, reject) => {
    // 动态分片在点击后延迟到达：响应会晚于页面切换，需按版本归属，不能并入旧试验。
    setTimeout(() => {
      import('./step1.js').then(resolve, reject)
    }, 900)
  })
  const row = document.createElement('li')
  row.textContent = `东谷：351 至 127 米（${chunk.describeStep1()}）`
  list.append(row)
  container.replaceChildren(list)
}

document.querySelector('#open')?.addEventListener('click', () => {
  renderB(document.querySelector('#profile'))
})

function renderB(container) {
  renderRouteB(container)
}
