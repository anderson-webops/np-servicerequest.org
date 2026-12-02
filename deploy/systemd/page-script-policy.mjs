import { readFileSync } from 'node:fs'
import process from 'node:process'

const sha256Source = /^'sha256-[\w+/-]{43}=?'$/iu
const hashSource = /^'(?:sha384-[\w+/-]{64}|sha512-[\w+/-]{86}={0,2})'$/iu
const scriptDirectives = new Set(['script-src', 'script-src-elem', 'script-src-attr'])
const policyHeader = 'content-security-policy:'

function allowsImmutableSources(sources) {
  return sources.length > 0 && sources.every(source =>
    source === '\'self\'' || sha256Source.test(source) || hashSource.test(source),
  )
}

export function hasImmutableScriptPolicy(policy) {
  if (!policy || policy.includes(','))
    return false

  const directives = new Map()
  for (const directive of policy.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/u)
    const key = name.toLowerCase()
    if (!scriptDirectives.has(key))
      continue
    if (directives.has(key))
      return false
    directives.set(key, sources)
  }

  const scripts = directives.get('script-src') || []
  const elements = directives.get('script-src-elem')
  const attributes = directives.get('script-src-attr')
  const deniesScripts = sources => sources.length === 1 && sources[0] === '\'none\''
  return allowsImmutableSources(scripts)
    && scripts.some(source => sha256Source.test(source))
    && (!elements || deniesScripts(elements) || allowsImmutableSources(elements))
    && (!attributes || deniesScripts(attributes))
}

if (import.meta.main) {
  const headers = readFileSync(process.argv[2], 'utf8')
  const policies = headers.split('\n')
    .filter(line => line.slice(0, policyHeader.length).toLowerCase() === policyHeader)
    .map(line => line.slice(policyHeader.length).trim())
  if (policies.length !== 1 || !hasImmutableScriptPolicy(policies[0])) {
    console.error('Expected one Content-Security-Policy with only same-origin or hashed scripts.')
    process.exitCode = 1
  }
}
