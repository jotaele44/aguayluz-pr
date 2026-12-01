#!/usr/bin/env node
// Fail on what a conflict resolution that keeps both sides leaves behind in
// JavaScript. A union-style resolution is harmless where the two sides only
// added lines, but where both changed the same lines it keeps both versions:
// in 2026-11 (#453) that left an import list declared twice, three
// `testMatch` keys in one Playwright config, two `onClick` props on one JSX
// element and a second `return` after the first. ESLint lints only part of
// src/, so most of that passed lint.
//
// For every tracked .js/.jsx/.mjs/.cjs file this checks that it parses and
// that it has none of:
// - a name bound twice at the top level (imports, const/let, function, class);
// - a key written twice in one object literal;
// - an attribute written twice on one JSX element;
// - a statement after `return`, `throw`, `break` or `continue` in the same
//   block (a function declaration there is hoisted, so it is allowed).
//
// tools/check_merge_integrity.py covers JSON, JSONL and conflict markers.
// Run from dashboard/: `npm run check:merge-integrity`.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseAst } from 'vite'

const EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs']
const TERMINATORS = new Set(['ReturnStatement', 'ThrowStatement', 'BreakStatement', 'ContinueStatement'])

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset && i < source.length; i += 1) if (source.charCodeAt(i) === 10) line += 1
  return line
}

function keyName(property) {
  if (property.computed) return null
  const { key } = property
  if (key.type === 'Identifier' || key.type === 'PrivateIdentifier') return key.name
  if (key.type === 'Literal') return String(key.value)
  return null
}

function patternNames(node, out) {
  if (!node) return out
  switch (node.type) {
    case 'Identifier': out.push(node); break
    case 'ObjectPattern':
      for (const p of node.properties) patternNames(p.type === 'RestElement' ? p.argument : p.value, out)
      break
    case 'ArrayPattern': for (const e of node.elements) patternNames(e, out); break
    case 'RestElement': patternNames(node.argument, out); break
    case 'AssignmentPattern': patternNames(node.left, out); break
    default: break
  }
  return out
}

function topLevelBindings(program) {
  const names = []
  for (let statement of program.body) {
    if ((statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration') && statement.declaration) {
      statement = statement.declaration
    }
    if (statement.type === 'ImportDeclaration') {
      for (const s of statement.specifiers) names.push(s.local)
    } else if (statement.type === 'VariableDeclaration' && statement.kind !== 'var') {
      for (const d of statement.declarations) patternNames(d.id, names)
    } else if ((statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') && statement.id) {
      names.push(statement.id)
    }
  }
  return names
}

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return
  visit(node)
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === 'string') walk(child, visit)
    } else if (value && typeof value.type === 'string') {
      walk(value, visit)
    }
  }
}

function unreachableAfter(statements, report) {
  const stop = statements.findIndex(s => TERMINATORS.has(s.type))
  if (stop === -1) return
  const next = statements.slice(stop + 1).find(s => s.type !== 'FunctionDeclaration' && s.type !== 'EmptyStatement')
  if (next) report(next.start, `statement after ${statements[stop].type.replace('Statement', '').toLowerCase()} is unreachable`)
}

/** Return [{ line, message }] for one file's source; empty when clean. */
export function checkSource(source, filename = 'input.jsx') {
  let program
  try {
    program = parseAst(source, { lang: 'jsx' }, filename)
  } catch (error) {
    const line = error.loc?.line ?? (typeof error.pos === 'number' ? lineOf(source, error.pos) : 1)
    const reason = String(error.message).split('\n').find(l => l.trim() && !/^Parse failed/.test(l)) ?? error.message
    return [{ line, message: `does not parse: ${reason.trim()}` }]
  }
  const findings = []
  const report = (offset, message) => findings.push({ line: lineOf(source, offset), message })

  const seen = new Map()
  for (const id of topLevelBindings(program)) {
    if (seen.has(id.name)) report(id.start, `'${id.name}' is bound twice at the top level (first on line ${lineOf(source, seen.get(id.name))})`)
    else seen.set(id.name, id.start)
  }

  walk(program, node => {
    if (node.type === 'ObjectExpression') {
      const keys = new Map()
      for (const p of node.properties) {
        if (p.type !== 'Property' || p.kind !== 'init') continue
        const name = keyName(p)
        if (name === null || name === '__proto__') continue
        if (keys.has(name)) report(p.start, `key '${name}' appears twice in one object (first on line ${lineOf(source, keys.get(name))})`)
        else keys.set(name, p.start)
      }
    } else if (node.type === 'JSXOpeningElement') {
      const attrs = new Map()
      for (const a of node.attributes) {
        if (a.type !== 'JSXAttribute') continue
        const name = a.name.type === 'JSXNamespacedName' ? `${a.name.namespace.name}:${a.name.name.name}` : a.name.name
        if (attrs.has(name)) report(a.start, `JSX attribute '${name}' appears twice on one element (first on line ${lineOf(source, attrs.get(name))})`)
        else attrs.set(name, a.start)
      }
    } else if (node.type === 'Program' || node.type === 'BlockStatement' || node.type === 'StaticBlock') {
      unreachableAfter(node.body, report)
    } else if (node.type === 'SwitchCase') {
      unreachableAfter(node.consequent, report)
    }
  })
  return findings.sort((a, b) => a.line - b.line)
}

function trackedFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root })
  return out.toString('utf8').split('\0').filter(name => name && EXTENSIONS.includes(path.extname(name)))
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(here, '..', '..')
  const annotate = process.env.GITHUB_ACTIONS === 'true'
  const files = trackedFiles(root)
  let problems = 0
  for (const name of files) {
    for (const { line, message } of checkSource(readFileSync(path.join(root, name), 'utf8'), name)) {
      problems += 1
      console.log(`${name}:${line}: ${message}`)
      if (annotate) console.log(`::error file=${name},line=${line}::${message}`)
    }
  }
  if (problems) {
    console.log(`MERGE_INTEGRITY_JS_FAIL ${problems} problem(s) in ${files.length} tracked JavaScript files`)
    process.exit(1)
  }
  console.log(`MERGE_INTEGRITY_JS_PASS ${files.length} tracked JavaScript files`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
