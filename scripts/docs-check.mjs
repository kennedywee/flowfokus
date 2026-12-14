import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MAX_DOC_LINES = 150

export function lengthFindings(source, path) {
  const lines = source.trimEnd().split('\n').length
  return lines > MAX_DOC_LINES
    ? [`${path}: ${lines} lines. Keep each doc to ${MAX_DOC_LINES} lines; move history and decisions to GitHub issues.`]
    : []
}

export function localLinks(source) {
  const withoutCode = source.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  return [...withoutCode.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)]
    .map(match => match[1].split('#')[0])
    .filter(target => target && !/^[a-z][a-z\d+.-]*:/i.test(target))
}

export function linkFindings(source, path, exists) {
  return localLinks(source)
    .filter(target => !exists(resolve(dirname(path), target)))
    .map(target => `${path}: broken link to ${target}`)
}

function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name)
    return entry.isDirectory() ? markdownFiles(path) : path.endsWith('.md') ? [path] : []
  })
}

function linkedFiles(root) {
  const top = readdirSync(root).filter(name => name.endsWith('.md')).map(name => resolve(root, name))
  const apps = readdirSync(resolve(root, 'apps'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .flatMap(entry => ['README.md', 'DESIGN.md'].map(name => resolve(root, 'apps', entry.name, name)))
    .filter(path => existsSync(path))
  return [...top, ...apps]
}

export function checkDocs(root) {
  const docs = markdownFiles(resolve(root, 'docs'))
  const findings = []
  for (const path of [...docs, ...linkedFiles(root)]) {
    const source = readFileSync(path, 'utf8')
    const name = relative(root, path)
    if (docs.includes(path)) findings.push(...lengthFindings(source, name))
    findings.push(...linkFindings(source, path, existsSync).map(finding => finding.replace(path, name)))
  }
  return findings
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const findings = checkDocs(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
  if (findings.length) {
    console.error(findings.join('\n'))
    process.exit(1)
  }
  console.log('Docs check passed.')
}
