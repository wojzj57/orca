const { join, normalize } = require('node:path')

// The flat runtime collector encounters two incompatible versions through the app and ssh2.
function forkWindowsRuntimeResources(resources, readPackage) {
  const location = (name) => join('node_modules', name)
  const direct = readPackage('tweetnacl')
  const parent = readPackage('bcrypt-pbkdf', readPackage('ssh2').packageDir)
  const child = readPackage('tweetnacl', parent.packageDir)
  const root = location(direct.name)
  const owner = location(parent.name)
  const nested = join(owner, root)
  const plan = new Map(resources.map((resource) => [normalize(resource.to), resource]))
  if (
    plan.size !== resources.length ||
    direct.name !== 'tweetnacl' ||
    child.name !== direct.name ||
    parent.name !== 'bcrypt-pbkdf' ||
    !parent.dependencies.includes(direct.name) ||
    plan.get(owner)?.from !== parent.packageDir ||
    ![child.packageDir, direct.packageDir].includes(plan.get(root)?.from) ||
    (plan.has(nested) && plan.get(nested).from !== child.packageDir)
  ) {
    throw new Error('Conflicting application or bcrypt-pbkdf runtime package locations.')
  }
  plan.set(root, { ...plan.get(root), from: direct.packageDir })
  if (direct.packageDir !== child.packageDir && !plan.has(nested)) {
    const consumer = plan.get(owner)
    plan.set(owner, {
      ...consumer,
      filter: [...(consumer.filter ?? []), '!node_modules/tweetnacl{,/**/*}']
    })
    plan.set(nested, { from: child.packageDir, to: nested })
  }
  return [...plan.values()]
}

module.exports = { forkWindowsRuntimeResources }
