export const ARTIFACT_VERSION = 'route-b/old'

async function renderRouteB(container) {
  const list = document.createElement('ol')
  try {
    const chunk = await import('./step1.js')
    const row = document.createElement('li')
    row.textContent = `东谷：351 至 127 米（${chunk.describeStep1()}）`
    list.append(row)
  } catch (error) {
    const row = document.createElement('li')
    row.textContent = `沿线剖面加载失败：${error.message}`
    list.append(row)
  }
  container.replaceChildren(list)
}

document.querySelector('#open')?.addEventListener('click', () => {
  renderRouteB(document.querySelector('#profile'))
})
