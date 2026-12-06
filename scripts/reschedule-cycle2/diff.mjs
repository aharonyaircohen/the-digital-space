// Minimal unified-diff writer using only plain JavaScript.
// It is pure: callers pass old/new text and receive patch text.

function toLines(text) {
  if (text === '') return {lines: [], trailingNewline: false}
  const lines = text.split('\n')
  const trailingNewline = lines.at(-1) === ''
  if (trailingNewline) lines.pop()
  return {lines, trailingNewline}
}

function lcsOps(oldLines, newLines) {
  const rows = oldLines.length + 1
  const cols = newLines.length + 1
  const table = Array.from({length: rows}, () => new Int32Array(cols))
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      table[i][j] = oldLines[i] === newLines[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const ops = []
  let i = 0
  let j = 0
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      ops.push({type: 'equal', line: oldLines[i]})
      i++
      j++
    } else if (j < newLines.length && (i === oldLines.length || table[i][j + 1] > table[i + 1][j])) {
      ops.push({type: 'insert', line: newLines[j]})
      j++
    } else {
      ops.push({type: 'delete', line: oldLines[i]})
      i++
    }
  }
  return ops
}

function hunkRanges(ops, context) {
  const changes = []
  ops.forEach((op, index) => {
    if (op.type !== 'equal') changes.push(index)
  })
  const ranges = []
  for (const index of changes) {
    const start = Math.max(0, index - context)
    let end = Math.min(ops.length, index + context + 1)
    const last = ranges.at(-1)
    if (last && start <= last.end + context) {
      last.end = Math.max(last.end, end)
    } else {
      ranges.push({start, end})
    }
  }
  return ranges
}

export function unifiedDiff(path, oldText, newText, {context = 3} = {}) {
  if (oldText === newText) return ''
  const oldFile = toLines(oldText)
  const newFile = toLines(newText)
  const ops = lcsOps(oldFile.lines, newFile.lines)
  const ranges = hunkRanges(ops, context)
  let oldConsumed = 0
  let newConsumed = 0
  let cursor = 0
  const output = [`--- a/${path}`, `+++ b/${path}`]
  for (const range of ranges) {
    while (cursor < range.start) {
      if (ops[cursor].type !== 'insert') oldConsumed++
      if (ops[cursor].type !== 'delete') newConsumed++
      cursor++
    }
    let oldCount = 0
    let newCount = 0
    const body = []
    for (let index = range.start; index < range.end; index++) {
      const op = ops[index]
      if (op.type === 'equal') {
        body.push(` ${op.line}`)
        oldCount++
        newCount++
      } else if (op.type === 'delete') {
        body.push(`-${op.line}`)
        oldCount++
      } else {
        body.push(`+${op.line}`)
        newCount++
      }
    }
    const oldStart = oldCount === 0 ? oldConsumed : oldConsumed + 1
    const newStart = newCount === 0 ? newConsumed : newConsumed + 1
    output.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`)
    output.push(...body)
    oldConsumed += oldCount
    newConsumed += newCount
    cursor = range.end
  }
  if (!oldFile.trailingNewline && newFile.trailingNewline) output.push('\\ No newline at end of file')
  return output.join('\n') + '\n'
}

export function buildPatch(files) {
  return files
    .filter(file => file.oldText !== file.newText)
    .map(file => unifiedDiff(file.path, file.oldText, file.newText))
    .join('')
}
