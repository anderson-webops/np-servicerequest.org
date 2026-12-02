import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const helper = require('@mapbox/node-pre-gyp')

const cli = require.resolve('@mapbox/node-pre-gyp/bin/node-pre-gyp')
const base = fileURLToPath(new URL('../.ai-work/runs/', import.meta.url))

test('native package archives stage and install with the locked tar provider', async (context) => {
  await mkdir(base, { recursive: true })
  const directory = await mkdtemp(path.join(base, 'native-archive-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const metadata = path.join(directory, 'package.json')
  const binary = path.join(directory, 'lib/binary/fixture.node')
  await writeFile(metadata, JSON.stringify({
    name: 'fixture',
    version: '1.0.0',
    main: 'index.js',
    binary: {
      module_name: 'fixture',
      module_path: 'lib/binary',
      package_name: 'fixture.tar.gz',
      host: 'file://./build/stage/',
    },
  }))

  const contents = 'synthetic native package bytes'
  await mkdir(path.dirname(binary), { recursive: true })
  await writeFile(binary, contents)
  const run = command => execFileSync(process.execPath, [cli, command], {
    cwd: directory,
    env: { PATH: process.env.PATH },
    timeout: 10000,
  })

  run('package')
  await rm(binary)
  run('install')
  assert.equal(helper.find(metadata), binary)
  assert.equal(await readFile(binary, 'utf8'), contents)
})
