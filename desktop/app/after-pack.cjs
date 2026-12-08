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
  const packagedServerModules = path.join(context.appOutDir, 'resources', 'server', 'node_modules')

  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error(`Missing PostgreSQL template source: ${source}`)
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error(`Missing packaged PostgreSQL template: ${target}`)
  }
  if (!fs.existsSync(path.join(packagedServerModules, 'next', 'package.json'))) {
    throw new Error(`Missing packaged standalone Next.js dependencies: ${packagedServerModules}`)
  }

  const restored = restoreDirectoryTree(source, target)
  console.log(`Verified standalone server dependencies in ${packagedServerModules}`)
  console.log(`Restored ${restored} PostgreSQL template directories omitted during packaging`)
}
