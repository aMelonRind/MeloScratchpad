
const { Range, InlayHint, Position } = require('vscode')

const tooBig = 10n ** 32n

/** @type {Set<string>} */
const notMath = new Set()

/** @type {Map<string, InlayHint[]>} */
const cache = new Map()

/**
 * @param {vscode.TextDocument} document 
 * @param {Range} range 
 * @returns {InlayHint[]}
 */
function runInlayMath(document, range) {
  const offset = range.start.line
  const lines = document.getText(new Range(offset, 0, range.end.line, 999)).split('\n')
  /** @type {InlayHint[][]} */
  const hints = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (notMath.has(line)) continue
    if (line.includes('=')) {
      if (!loadCache(line, offset + i, hints)) {
        const res = runLine(offset + i, line)
        if (res.length) {
          if (!line.includes('random')) {
            cache.set(line.trimEnd(), res)
          }
          hints.push(res)
        } else {
          notMath.add(line)
        }
      }
    } else if (isAllMath(line)) {
      if (!loadCache(line, offset + i, hints)) {
        const res = runSegment(line, true)
        let added = false
        if (res && res[0] !== res[1]) {
          const leftover = line.slice(0, -res[0].trimStart().length)
          if (!leftover || leftover.endsWith(' ') || leftover.endsWith(':') || leftover.endsWith('x')) {
            const hint = new InlayHint(new Position(offset + i, line.trimEnd().length), ` = ${res[1]}`)
            hint.tooltip = `${res[0].trim()}\n${res[2]}`
            hints.push([hint])
            if (!line.includes('random')) {
              cache.set(line.trimEnd(), [hint])
            }
            added = true
          }
        }
        if (!added) {
          notMath.add(line)
        }
      }
    }
  }
  if (notMath.size > 1024) {
    notMath.clear()
  }
  if (cache.size > 1024) {
    cache.clear()
  }
  return hints.flat()
}

/**
 * @param {string} line 
 * @param {number} lineNumber 
 * @param {InlayHint[][]} into 
 */
function loadCache(line, lineNumber, into) {
  line = line.trimEnd()
  const c = cache.get(line)
  if (!c) return false
  if (c[0]?.position.line === lineNumber) {
    into.push(c)
  } else {
    into.push(c.map(h => {
      const hint = new InlayHint(h.position.with(lineNumber), h.label)
      hint.tooltip = h.tooltip
      return hint
    }))
  }
  return true
}

/**
 * @param {string} line 
 * @returns {boolean}
 */
function isAllMath(line) {
  if (line.includes('{') || line.includes('[') || !line.trim()) {
    return false
  }
  // this sucks
  // for (const name of line.matchAll(/\b[A-Za-z]\w+\b/g)) {
  //   if (!(name[0] in Math) && !/^\d+n$/.test(name[0])) {
  //     return false
  //   }
  // }
  return true
}

/**
 * @param {number} lineNum 
 * @param {string} line 
 * @returns {InlayHint[]}
 */
function runLine(lineNum, line) {
  const segments = line.split(/=(?= (?!\d|-)|$)/g)
  segments.pop()
  /** @type {InlayHint[]} */
  const list = []
  let index = 0
  for (const segment of segments) {
    index += segment.length + 1
    const trim = segment.trim()
    if (!trim) continue
    const res = runSegment(trim)
    if (res != null && res[0] !== res[1]) {
      const [expr, str, value] = res
      const hint = new InlayHint(new Position(lineNum, index), ` ${str}`)
      hint.tooltip = `${expr.trim()}\n${value}`
      list.push(hint)
    }
  }
  return list
}

/** @type {{ [operator: string]: number }} */
const prec = {
  '+': 10,
  '-': 10,
  '*': 11,
  '/': 11,
  '%': 11,
  '**': 13,
  '&': 5,
  '|': 6,
  '^': 7,
  '<<': 8,
  '>>': 8,
  '>>>': 8,
  '~': 9,
}
const opInit = '+-*/%&|^<>~'
/** @type {{ [op: string]: (left: any, right: any) => any }} */
const ops = {
  '+': (l, r) => l + r,
  '-': (l, r) => l - r,
  '*': (l, r) => l * r,
  '/': (l, r) => l / r,
  '%': (l, r) => l % r,
  '**': (l, r) => l ** r,
  '&': (l, r) => l & r,
  '|': (l, r) => l | r,
  '^': (l, r) => l ^ r,
  '<<': (l, r) => l << r,
  '>>': (l, r) => l >> r,
  '>>>': (l, r) => l >>> r,
}

/**
 * @param {string} seg 
 * @returns {[expr: string, res: string, value: number | bigint]?}
 */
function runSegment(seg, suppressNoop = false) {
  const DEBUG = false

  let cursor = seg.length
  // precedence +- */ % ** & | ^ << >> >>> ~
  //             0  1 2  3 4 5 6  7  8   9 10
  /** @typedef {")"} Parenthesis */
  /** @type {(keyof prec | Parenthesis | ',' | number | bigint | string & {})[]} */
  const stack = [')']
  let wasExpr = false
  let invalid = false
  let invalidMsg = null
  let didAnyCalc = false
  let lastNumber = -1
  let possibleUnary = false
  const notUnary = () => {
    if (possibleUnary) {
      collapse()
      possibleUnary = false
    }
  }
  const checkUnary = () => {
    if (possibleUnary) {
      if (stack.pop() === '-') {
        // special: exponent before unary
        if (stack.at(-2) === '**') {
          stack.push('*')
          collapse()
          stack.pop()
        }
        const index = stack.length - 1
        stack[index] = -stack[index]
      }
      possibleUnary = false
      wasExpr = true
      return true
    }
    return false
  }
  try {
    while (cursor--, skipSpaces(), !invalid && cursor >= 0) {
      const c = seg[cursor]
      if (wasExpr) {
        // match operators
        if (c === ')' && lastNumber === cursor + 1) {
          return suppressNoop ? null : [
            seg.slice(cursor) + '\nimplicit multiplication is ambiguous — use `*`',
            'Err: Implicit Multiplication',
            NaN
          ]
        }
        if (c === '(') {
          // match function or end parenthesis
          const nameMatch = seg.slice(0, cursor).match(/\b[A-Za-z]\w*$/)
          //@ts-ignore
          if (nameMatch && nameMatch[0] in Math && typeof Math[nameMatch[0]] === 'function') {
            const method = nameMatch[0]
            cursor -= method.length
            const params = []
            if (stack.at(-1) !== ')') {
              collapse(-1)
              /** @type {any} */
              let next = ','
              while (next !== ')') {
                next = stack.pop()
                if (isNumber(next)) {
                  params.push(typeof next === 'bigint' ? Number(next) : next)
                }
              }
            } else {
              stack.pop() // )
            }
            //@ts-ignore
            stack.push(Math[method](...params))
            if (cursor >= 5 && seg.slice(cursor - 5, cursor) === 'Math.') {
              cursor -= 5
            }
            didAnyCalc = true
          } else {
            const numberMatch = seg.slice(0, cursor).match(/\b\d+$/)
            if (numberMatch) {
              return suppressNoop ? null : [
                seg.slice(cursor - numberMatch[0].length) + '\nimplicit multiplication is ambiguous — use `*`',
                'Err: Implicit Multiplication',
                NaN
              ]
            }
            collapse(-2)
          }
          continue
        } else if (c === ',') {
          collapse(-1)
          stack.push(',')
          wasExpr = false
          continue
        } else if (opInit.includes(c)) {
          // record operator type
          let op = c
          let test = op
          if ((test = seg.slice(cursor - 1, cursor + 1)) in prec) {
            op = test
            if ((test = seg.slice(cursor - 2, cursor + 1)) in prec) {
              op = test
              cursor--
            }
            cursor--
          }
          if (op in prec) {
            // special: highest precedence, single value op
            if (op === '~') {
              const last = stack.at(-1)
              if (!isNumber(last)) break
              stack[stack.length - 1] = ~last
              didAnyCalc = true
              continue
            }
  
            stack.push(op)
            if (prec[op] === prec['+']) {
              possibleUnary = true
            } else {
              collapse()
            }
            wasExpr = false
            continue
          }
        }
      } else {
        if (c === ')') {
          notUnary()
          stack.push(')')
          wasExpr = false
          continue
        } else {
          const nameMatch = seg.slice(0, cursor + 1).match(/\b[A-Za-z]\w*$/)
          //@ts-ignore
          if (nameMatch && nameMatch[0] in Math && typeof Math[nameMatch[0]] === 'number') {
            const field = nameMatch[0]
            cursor -= field.length - 1
            notUnary()
            //@ts-ignore
            stack.push(Math[field])
            if (cursor >= 5 && seg.slice(cursor - 5, cursor) === 'Math.') {
              cursor -= 5
            }
            wasExpr = true
            continue
          }
          const str = seg.slice(0, cursor + 1)
          const match = str.match(/0x[0-9a-fA-F]+$/)
          ?? str.match(/0b[01]+$/)
          ?? str.match(/0o[0-7]+$/)
          ?? str.match(/(?:0|[1-9]\d*(?:[,_]\d\d\d)*)(?:\.\d+)?(?:[Ee]-?\d+)?$/)
          if (match) {
            const num = +match[0].replaceAll(/[,_]/g, '')
            if (isNaN(num)) {
              if (DEBUG) {
                throw new Error(`numeric mismatch: ${match[0]}`)
              } else {
                invalid = true
                return null
              }
            } else {
              notUnary()
              stack.push(num)
              cursor -= match[0].length - 1
              lastNumber = cursor
              wasExpr = true
              continue
            }
          }
          const bnMatch = str.match(/(\d+)n$/)
          if (bnMatch) {
            notUnary()
            stack.push(BigInt(bnMatch[1]))
            cursor -= bnMatch[0].length - 1
            wasExpr = true
            continue
          }
          // special: unary
          if (checkUnary()) {
            cursor++
            continue
          }
        }
        if (c === '(') {
          wasExpr = true
          cursor++
          continue
        }
      }
      break
    }
    checkUnary()
    collapse(-2)
  } catch (e) {
    if (DEBUG) {
      console.error(e)
    }
  }

  if (invalid) {
    return suppressNoop || !invalidMsg ? null : [seg.slice(cursor + 1), invalidMsg, NaN]
  }
  if ((!suppressNoop || didAnyCalc)
    && stack.length === 1
    && (typeof stack[0] === 'number' || typeof stack[0] === 'bigint')
    && (cursor < 0 || seg[cursor + 1] === ' ')
  ) {
    const rawstr = `${stack[0]}`
    let res = /\d\d\d\d/.test(rawstr) ? stack[0].toLocaleString() : rawstr
    if (typeof stack[0] === 'number'
      && res.includes('.')
      && rawstr.length - rawstr.lastIndexOf('.') > res.length - res.lastIndexOf('.')
    ) {
      res = '≈' + res
    }
    //@ts-ignore
    return [seg.slice(cursor + 1), res, stack[0]]
  }
  return DEBUG ? [seg.slice(cursor + 1), 'Err: ' + stringifyStack(), NaN] : null

  function skipSpaces() {
    while (cursor >= 0 && !seg[cursor].trim()) {
      cursor--
    }
    // this doesn't work...?
    // if (seg[cursor]?.trim()) {
    //   cursor = seg.slice(0, cursor).trimEnd?.().length - 1
    // }
  }

  function collapse(id = 0) {
    if (id < 0 && (stack.at(-1) === '+' || stack.at(-1) === '-')) {
      if (stack.pop() === '-') {
        const index = stack.length - 1
        stack[index] = -stack[index]
      }
    }
    if (!id) {
      //@ts-ignore
      const rop = prec[stack.at(-3)]
      //@ts-ignore
      const lop = prec[stack.at(-1)]
      if (rop <= lop && (rop !== lop || rop !== prec['**'])) {
        return
      }
    }
    const op = id ? 'up' : stack.pop()
    //@ts-ignore
    const upTo = op === 'up' ? -1 : prec[op] - (op === '**' ? 1 : 0)
    if (typeof upTo !== 'number') {
      if (DEBUG) {
        throw new Error(`Unexpected initial element while collapsing: ${op} ${seg} ${stringifyStack()}`)
      } else {
        invalid = true
        return
      }
    }
    /** @type {any} */
    let left = stack.pop()
    if (!isNumber(left)) {
      if (DEBUG) {
        throw new Error(`Unexpected element while collapsing: ${left} ${seg} ${stringifyStack()}`)
      } else {
        invalid = true
        return
      }
    }
    let lbn = typeof left === 'bigint'
    let cursor = stack.length
    if (seg === '2 ** 3 ** 2') {
      console.log(stack)
    }
    while (cursor -= 2, cursor >= 0) {
      //@ts-ignore
      const p = prec[stack[cursor + 1]]
      if (p <= upTo) break
      /** @type {any} */
      const op = stack.pop()
      if (op === ')' || op === ',') {
        stack.push(op)
        break
      }
      /** @type {any} */
      let right = stack.pop()
      const rbn = typeof right === 'bigint'
      if (p >= 4) {
        // bitwise ops
        if (lbn || rbn) {
          if (!lbn) {
            left = BigInt(Math.trunc(left))
            lbn = true
          }
          if (!rbn) {
            right = BigInt(Math.trunc(right))
          }
        }
      } else {
        if (lbn !== rbn) {
          if (!lbn) {
            if (Number.isInteger(left)) {
              left = BigInt(left)
              lbn = true
            } else {
              right = Number(right)
            }
          } else if (Number.isInteger(right)) {
            right = BigInt(right)
          } else {
            left = Number(left)
            lbn = false
          }
        }
      }
      const func = ops[op]
      if (!func) break
      if (lbn
        && (left > tooBig || -left > tooBig || (op === '**' || op === '<<') && (right > 9999n || right < -9999n))
      ) {
        invalid = true
        invalidMsg = 'Err: Number Too Big'
        return
      }
      left = func(left, right)
      didAnyCalc = true
    }
    cursor++
    if (id === -2 && stack[cursor] === ')') {
      stack.pop()
    }
    stack.push(left)
    if (op && op !== 'up') {
      stack.push(op)
    }
  }

  function stringifyStack() {
    return JSON.stringify(stack.map(v => typeof v === 'bigint' ? Number(v) : v).reverse())
  }
}

/**
 * @param {*} n 
 */
function isNumber(n) {
  return typeof n === 'number' || typeof n === 'bigint'
}

module.exports = { runInlayMath }
