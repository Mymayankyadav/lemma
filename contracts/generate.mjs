import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const contractDir = dirname(fileURLToPath(import.meta.url))
const repoDir = resolve(contractDir, '..')
const draft = 'https://json-schema.org/draft/2020-12/schema'
const identifier = /^[A-Z][A-Za-z0-9]*$/
const wireField = /^[a-z][a-zA-Z0-9_]*$/
const kotlinKeywords = new Set([
  'as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is',
  'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof',
  'val', 'var', 'when', 'while',
])

const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const fail = reason => { throw new Error(reason) }
const has = (schema, name) => Object.hasOwn(schema, name)
const literalTypes = ['string', 'number', 'boolean']
const quote = value => JSON.stringify(value)

function checkKeys(schema, ...keywords) {
  const allowed = new Set(['title', 'description', ...keywords])
  for (const key of Object.keys(schema)) {
    if (!allowed.has(key)) fail('Unsupported schema keyword: ' + key)
  }
}

function discriminator(properties, field) {
  const value = properties[field]
  if (has(value, 'const')) return [value.const]
  return value.enum
}

function oneOfObjectVariants(schema) {
  const variants = schema.oneOf
  if (!Array.isArray(variants) || variants.length < 2 ||
      variants.some(variant => variant.type !== 'object' || !identifier.test(variant.title ?? ''))) {
    fail('oneOf requires two or more named object variants')
  }
  const keys = variants[0].required ?? []
  const key = keys.find(field => {
    const seen = new Set()
    for (const variant of variants) {
      if (!variant.required?.includes(field) || !has(variant.properties ?? {}, field)) return false
      const values = discriminator(variant.properties, field)
      if (!Array.isArray(values) || values.length === 0) return false
      for (const value of values) {
        if (typeof value !== 'string' || seen.has(value)) return false
        seen.add(value)
      }
    }
    return true
  })
  if (key) return { variants, tagged: true }

  // Different required keys alone do not prove exclusivity. Every pair must
  // have disjoint tags or require a key forbidden by the other closed object.
  const requiresExcludedField = (variant, other) =>
    (variant.required ?? []).some(field => !has(other.properties ?? {}, field))
  // A mixed union can be disjoint by tags for one pair and by fields for another.
  const distinctTags = (left, right) => (left.required ?? []).some(field => {
    if (!right.required?.includes(field)) return false
    const a = discriminator(left.properties, field), b = discriminator(right.properties, field)
    return a?.length && b?.length && a.every(value => !b.includes(value))
  })
  const disjoint = variants.every((variant, index) =>
    variant.additionalProperties === false && variants.slice(0, index).every(other =>
      requiresExcludedField(variant, other) || requiresExcludedField(other, variant) || distinctTags(variant, other)))
  if (!disjoint) fail('oneOf variants must have disjoint required string tags or disjoint closed object shapes')
  return { variants, tagged: false }
}

function readManifest(directory) {
  const manifest = readJson(resolve(directory, 'manifest.json'))
  if (manifest.protocolVersion !== 1 || !Array.isArray(manifest.schemas) || manifest.schemas.length === 0) {
    fail('Unsupported contracts manifest')
  }
  const extensions = manifest.extensions ?? []
  if (!Array.isArray(extensions) || extensions.length > 1 ||
      extensions.some(entry => entry?.protocolVersion !== 2 ||
        !Array.isArray(entry.schemas) || entry.schemas.length === 0)) {
    fail('Unsupported contracts manifest extension')
  }
  const schemaPath = /^v([12])\/[a-z-]+\.schema\.json$/
  return [manifest, ...extensions].flatMap(({ protocolVersion, schemas }) => schemas.map(entry => {
    if (schemaPath.exec(entry.schema)?.[1] !== String(protocolVersion)) fail('Invalid schema path in contracts manifest')
    const schema = readJson(resolve(directory, entry.schema))
    const id = 'https://schemas.lemma.invalid/life/' + entry.schema
    if (schema.$schema !== draft || schema.$id !== id) fail('Unexpected schema identifier for ' + entry.schema)
    return schema
  }))
}

/** Generate data types from a closed vocabulary. Wire bounds are enforced by the schemas. */
export function generateContracts(directory = contractDir) {
  const documents = readManifest(directory)
  const named = new Map()
  const refs = new Map()
  const variantsOf = new Map()
  const excludedVariantFields = new Map()
  let usesWireJson = false

  function register(schema, id) {
    if (!identifier.test(schema.title ?? '')) fail('Schema needs an UpperCamelCase title')
    const previous = named.get(schema.title)
    if (previous && JSON.stringify(previous.schema) !== JSON.stringify(schema)) {
      fail('Conflicting generated type: ' + schema.title)
    }
    if (!previous) named.set(schema.title, { schema, id })
    return schema.title
  }

  for (const doc of documents) {
    const { $schema, $id, $defs = {}, ...root } = doc
    if (refs.has($id)) fail('Duplicate schema identifier: ' + $id)
    refs.set($id, register(root, $id))
    for (const [key, definition] of Object.entries($defs)) {
      if (!identifier.test(key)) fail('Invalid schema definition: ' + key)
      refs.set($id + '#/$defs/' + key, register(definition, $id))
    }
  }

  function inspect(schema, id, declaration) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) fail('Expected a schema object')
    if (has(schema, '$ref')) {
      checkKeys(schema, '$ref')
      if (typeof schema.$ref !== 'string') fail('Expected a string schema reference')
      const target = refs.get(new URL(schema.$ref, id).href)
      if (!target) fail('Unknown contract reference: ' + schema.$ref)
      return { kind: 'ref', target }
    }
    if (!declaration && schema.title) return { kind: 'ref', target: register(schema, id) }
    if (has(schema, 'const')) {
      checkKeys(schema, 'const')
      if (!literalTypes.includes(typeof schema.const) || (
        typeof schema.const === 'number' && !Number.isSafeInteger(schema.const)
      )) fail('Unsupported constant')
      return { kind: 'literal', value: schema.const }
    }
    if (has(schema, 'oneOf')) {
      checkKeys(schema, 'oneOf')
      const { variants, tagged } = oneOfObjectVariants(schema)
      const fields = tagged ? [] : [...new Set(variants.flatMap(variant => Object.keys(variant.properties ?? {})))]
      const names = variants.map(variant => {
        const name = register(variant, id)
        const existing = variantsOf.get(name)
        if (existing && existing !== schema.title) fail('Variant has multiple parents: ' + name)
        variantsOf.set(name, schema.title)
        // TypeScript otherwise allows a mixture of known fields from
        // different members of an untagged union.
        if (!tagged) excludedVariantFields.set(name, fields.filter(field => !has(variant.properties ?? {}, field)))
        return name
      })
      return { kind: 'union', variants: names }
    }
    if (schema.type === 'object' && has(schema, 'maxProperties') && !has(schema, 'properties')) {
      checkKeys(schema, 'type', 'maxProperties', 'propertyNames')
      if (schema.propertyNames !== undefined) {
        checkKeys(schema.propertyNames, 'enum')
        const keys = schema.propertyNames.enum
        if (!Array.isArray(keys) || !keys.length || keys.some(key => typeof key !== 'string')) fail('Invalid dictionary key set')
      }
      if (!Number.isSafeInteger(schema.maxProperties) || schema.maxProperties < 0) fail('Invalid JSON object size')
      usesWireJson = true
      return { kind: 'dictionary', keys: schema.propertyNames?.enum }
    }
    if (schema.type === 'object') {
      checkKeys(schema, 'type', 'properties', 'required', 'additionalProperties')
      const properties = schema.properties ?? {}
      const required = new Set(schema.required ?? [])
      if (schema.additionalProperties !== false || !identifier.test(schema.title ?? '') ||
          [...required].some(key => !has(properties, key))) fail('Expected a named, closed object')
      const fields = Object.entries(properties).map(([name, value]) => {
        if (!wireField.test(name)) fail('Unsupported wire field name: ' + name)
        const type = inspect(value, id)
        if (type.kind === 'literal' && !required.has(name)) fail('Unsupported optional constant: ' + name)
        return { name, type, required: required.has(name) }
      })
      return { kind: 'object', fields }
    }
    if (schema.type === 'array') {
      checkKeys(schema, 'type', 'items', 'minItems', 'maxItems', 'uniqueItems')
      if (has(schema, 'uniqueItems') && typeof schema.uniqueItems !== 'boolean') fail('Invalid array uniqueness constraint')
      return { kind: 'array', item: inspect(schema.items, id) }
    }
    if (has(schema, 'enum')) {
      checkKeys(schema, 'type', 'enum')
      if (schema.type === 'integer' && identifier.test(schema.title ?? '') && Array.isArray(schema.enum) &&
          schema.enum.length && new Set(schema.enum).size === schema.enum.length &&
          schema.enum.every(value => Number.isInteger(value) && value >= 0 && value <= 2147483647)) {
        return { kind: 'enum', integers: true, symbols: schema.enum.map(value => 'N' + value), values: schema.enum }
      }
      if (schema.type !== 'string' || !identifier.test(schema.title ?? '') ||
          !Array.isArray(schema.enum) || !schema.enum.length ||
          schema.enum.some(value => typeof value !== 'string' || !/^[a-z][a-z0-9_.-]*$/.test(value))) {
        fail('Expected a named string enum')
      }
      const symbols = schema.enum.map(value => value.toUpperCase().replace(/[.-]/g, '_'))
      if (new Set(symbols).size !== symbols.length) fail('Conflicting Kotlin enum symbols: ' + schema.title)
      return { kind: 'enum', symbols, values: schema.enum }
    }
    if (schema.type === 'string') {
      checkKeys(schema, 'type', 'minLength', 'maxLength', 'pattern', 'format', 'not')
      if (has(schema, 'not')) checkKeys(schema.not, 'pattern')
      if (has(schema, 'format') && !['date', 'date-time'].includes(schema.format)) fail('Unsupported string format')
    } else if (schema.type === 'integer') {
      checkKeys(schema, 'type', 'minimum', 'maximum')
      if (!Number.isInteger(schema.minimum) || !Number.isInteger(schema.maximum) ||
          schema.minimum < -2147483648 || schema.maximum > 2147483647) fail('Integer exceeds Kotlin Int bounds')
    } else if (schema.type === 'boolean') {
      checkKeys(schema, 'type')
    } else if (Array.isArray(schema.type) && schema.type.length === 2 && schema.type.includes('null')) {
      checkKeys(schema, 'type')
      const member = schema.type.find(type => type !== 'null')
      if (!['string', 'boolean'].includes(member)) fail('Unsupported nullable schema type')
      return { kind: 'nullable', member: { kind: 'scalar', scalar: member } }
    } else {
      fail('Unsupported schema type: ' + schema.type)
    }
    return { kind: 'scalar', scalar: schema.type }
  }

  const types = new Map()
  for (const [name, { schema, id }] of named) {
    types.set(name, inspect(schema, id, name))
  }
  const sorted = [...types.keys()].sort()

  function rendered(type, language) {
    const kotlin = language === 'kt'
    switch (type.kind) {
      case 'dictionary':
        if (kotlin) return 'Map<String, WireJsonValue>'
        return type.keys
          ? `Readonly<Partial<Record<${type.keys.map(quote).join(' | ')}, WireJsonValue>>>`
          : 'Readonly<Record<string, WireJsonValue>>'
      case 'ref': return type.target
      case 'literal': return kotlin
        ? ({ string: 'String', boolean: 'Boolean', number: 'Int' })[typeof type.value]
        : quote(type.value)
      case 'scalar': return (kotlin
        ? { string: 'String', integer: 'Int', boolean: 'Boolean' }
        : { string: 'string', integer: 'number', boolean: 'boolean' })[type.scalar]
      case 'array': return kotlin ? `List<${rendered(type.item, language)}>` : `ReadonlyArray<${rendered(type.item, language)}>`
      case 'nullable': return kotlin ? `${rendered(type.member, language)}?` : `${rendered(type.member, language)} | null`
      default: fail('Schema variant must have a named declaration: ' + type.kind)
    }
  }

  const ts = [
    '// Generated by contracts/generate.mjs. Run npm run contracts:gen to update.',
    '// Generated types describe wire shape. Validate bounds and authority at the consumer boundary.',
  ]
  const kt = [
    '// Generated by contracts/generate.mjs. Do not edit.',
    'package org.lemma.contracts.v1',
    '',
    '// Missing is distinct from a present nullable value.',
    'sealed interface WireField<out T> {',
    '    data object Missing : WireField<Nothing>',
    '    data class Present<T>(val value: T) : WireField<T>',
    '}',
  ]
  if (usesWireJson) {
    ts.push('', 'export type WireJsonValue = null | boolean | number | string | ReadonlyArray<WireJsonValue> | {readonly [key: string]: WireJsonValue}')
    kt.push('', 'sealed interface WireJsonValue {',
      '    data object Null : WireJsonValue',
      '    data class Bool(val value: Boolean) : WireJsonValue',
      '    data class Number(val json: String) : WireJsonValue',
      '    data class Text(val value: String) : WireJsonValue',
      '    data class Sequence(val value: List<WireJsonValue>) : WireJsonValue',
      '    data class Object(val value: Map<String, WireJsonValue>) : WireJsonValue',
      '}')
  }
  for (const name of sorted) {
    const type = types.get(name)
    ts.push('')
    kt.push('')
    if (type.kind === 'object') {
      if (type.fields.length === 0) {
        ts.push(`export type ${name} = Readonly<Record<PropertyKey, never>>`)
      } else {
        ts.push(`export interface ${name} {`)
        for (const field of type.fields) {
          ts.push(`  readonly ${field.name}${field.required ? '' : '?'}: ${rendered(field.type, 'ts')}`)
        }
        for (const field of excludedVariantFields.get(name) ?? []) ts.push(`  readonly ${field}?: never`)
        ts.push('}')
      }
      const dynamic = type.fields.filter(field => field.type.kind !== 'literal')
      const constant = type.fields.filter(field => field.type.kind === 'literal')
      const parent = variantsOf.get(name)
      const suffix = parent ? ` : ${parent}` : ''
      const key = field => kotlinKeywords.has(field.name) ? '`' + field.name + '`' : field.name
      if (dynamic.length) {
        kt.push(`data class ${name}(`)
        for (const field of dynamic) {
          const t = rendered(field.type, 'kt')
          kt.push(`    val ${key(field)}: ${field.required ? t : `WireField<${t}> = WireField.Missing`},`)
        }
        kt.push(`)${suffix}${constant.length ? ' {' : ''}`)
      } else {
        kt.push(`data object ${name}${suffix}${constant.length ? ' {' : ''}`)
      }
      for (const field of constant) {
        kt.push(`    val ${key(field)}: ${rendered(field.type, 'kt')} = ${quote(field.type.value)}`)
      }
      if (constant.length) kt.push('}')
    } else if (type.kind === 'union') {
      ts.push(`export type ${name} = ${type.variants.join(' | ')}`)
      kt.push(`sealed interface ${name}`)
    } else if (type.kind === 'enum') {
      ts.push(`export type ${name} = ${type.values.map(quote).join(' | ')}`)
      kt.push(`enum class ${name}(val wireValue: ${type.integers ? 'Int' : 'String'}) {`)
      type.values.forEach((value, index) => kt.push(`    ${type.symbols[index]}(${quote(value)}),`))
      kt.push('}')
    } else {
      ts.push(`export type ${name} = ${rendered(type, 'ts')}`)
      kt.push(`typealias ${name} = ${rendered(type, 'kt')}`)
    }
  }
  return { ts: ts.join('\n') + '\n', kotlin: kt.join('\n') + '\n' }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { check: { type: 'boolean' }, 'ts-out': { type: 'string' }, 'kotlin-out': { type: 'string' } },
  })
  const tsOut = resolve(values['ts-out'] ?? resolve(repoDir, 'src/contracts/index.ts'))
  const kotlinOut = resolve(values['kotlin-out'] ?? resolve(repoDir, 'dist/contracts/LemmaLifeContracts.kt'))
  const generated = generateContracts()
  if (values.check) {
    if (readFileSync(tsOut, 'utf8') !== generated.ts) fail('Generated TypeScript is stale. Run npm run contracts:gen.')
  } else {
    for (const [path, content] of [[tsOut, generated.ts], [kotlinOut, generated.kotlin]]) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
    }
  }
}
