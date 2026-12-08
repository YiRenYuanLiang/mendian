const fs = require('node:fs')
const path = require('node:path')

function restoreDirectoryTree(sourceDir, targetDir) {
  let restored = 0

  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue

    const sourceChild = path.join(sourceDir, entry.name)
    const targetChild = path.join(targetDir, entry.name)
    if (!fs.existsSync(targetChild)) {
      fs.mkdirSync(targetChild, { recursive: true })
      restored += 1
    }
    restored += restoreDirectoryTree(sourceChild, targetChild)
  }

  return restored
}

module.exports = async function afterPack(context) {
  const source = path.join(context.packager.projectDir, 'resources', 'pgdata-template')
  const target = path.join(context.appOutDir, 'resources', 'pgdata-template')

  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error(`Missing PostgreSQL template source: ${source}`)
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error(`Missing packaged PostgreSQL template: ${target}`)
  }

  const restored = restoreDirectoryTree(source, target)
  console.log(`Restored ${restored} PostgreSQL template directories omitted during packaging`)
}
