
const { Position, Range, FoldingRange } = require('vscode')
const syntaxes = require('../syntaxes/melosp.tmLanguage.json')

const repo = syntaxes.repository
const jscbBeginRegex = new RegExp(repo.jscodeblock.begin)
const jscbEndRegex = new RegExp(repo.jscodeblock.end)
const jscbFlagKey = +(Object.entries(repo.jscodeblock.beginCaptures).find(([k, v]) => v.name.includes('flags'))?.[0] ?? 3)
const jsspBeginRegex = new RegExp(repo.jssnippet.begin)
const jsspWhileRegex = new RegExp(repo.jssnippet.while)
const jsspFlagKey = +(Object.entries(repo.jssnippet.beginCaptures).find(([k, v]) => v.name.includes('flags'))?.[0] ?? 2)

const OUTPUT_REGEX = /^\/\/<(?: |$)/
const OUTPUT_REGEX_MULTI = /^\/\/<(?: |$)/gm

/**
 * @abstract
 */
class EmbedJsRegion {
  /** @readonly @type {EmbedJsRegionType} */ type
  /** @readonly @type {string | null} */ name
  /** @readonly @type {(EmbedJsRegionFlag | (string & {}))[] | null} */ flags
  /** @readonly @type {number} */ start
  /** @readonly @type {vscode.Range} */ range
  /** @readonly @type {string} */ content
  /** @readonly @type {string} */ code
  /** @readonly @type {vscode.Range} */ resultRange
  /** @readonly @type {string} */ oldResult
  /** @readonly @type {boolean} */ newLineAfter

  /**
   * @param {EmbedJsRegionType} type 
   * @param {string | null} name 
   * @param {(EmbedJsRegionFlag | (string & {}))[] | null} flags 
   * @param {number} start 
   * @param {vscode.Range} range 
   * @param {string} content 
   * @param {string} code 
   * @param {vscode.Range} resultRange 
   * @param {string} oldResult 
   * @param {boolean} newLineAfter 
   */
  constructor(type, name, flags, start, range, content, code, resultRange, oldResult, newLineAfter) {
    this.type = type
    this.name = name
    this.flags = flags
    this.start = start
    this.range = range
    this.content = content
    this.code = code
    this.resultRange = resultRange
    this.oldResult = oldResult.trim()
    this.newLineAfter = newLineAfter
  }
  /**
   * @param {number} id 
   * @returns {SerializableEmbedJsRegion}
   */
  toSerializable(id) {
    const { name, type, flags, code, oldResult } = this
    return { id, name, type, flags, code, oldResult }
  }
  /**
   * @returns {FoldingRange?}
   */
  getFoldingRange() {
    return new FoldingRange(this.range.start.line, this.range.end.line)
  }
  /**
   * @param {vscode.TextDocument} document 
   * @param {Range[]} rangesAccepter 
   * @param {Range[]} resultRangesAccepter 
   */
  getDecorationRange(document, rangesAccepter, resultRangesAccepter) {}
}

class EmbedJsCodeblockRegion extends EmbedJsRegion {
  /**
   * @param {string | null} name 
   * @param {(EmbedJsRegionFlag | (string & {}))[] | null} flags 
   * @param {number} start 
   * @param {vscode.Range} range 
   * @param {string} content 
   * @param {string} code 
   * @param {vscode.Range} resultRange 
   * @param {string} oldResult 
   */
  static of(name, flags, start, range, content, code, resultRange, oldResult) {
    return new EmbedJsCodeblockRegion(
      'jscodeblock', name, flags, start, range, content, code, resultRange, oldResult, false
    )
  }
  getFoldingRange() {
    return new FoldingRange(this.range.start.line - 1, this.range.end.line)
  }
  /**
   * @param {vscode.TextDocument} document 
   * @param {Range[]} rangesAccepter 
   * @param {Range[]} resultRangesAccepter 
   */
  getDecorationRange(document, rangesAccepter, resultRangesAccepter) {
    if (this.range.end.line > this.range.start.line) {
      rangesAccepter.push(shrinkBy1(document, this.range))
      if (this.oldResult) {
        resultRangesAccepter.push(shrinkBy1(document, this.resultRange))
      }
    }
  }
}

class EmbedJsSnippetRegion extends EmbedJsRegion {
  /**
   * @param {string | null} name 
   * @param {(EmbedJsRegionFlag | (string & {}))[] | null} flags 
   * @param {number} start 
   * @param {vscode.Range} range 
   * @param {string} content 
   * @param {vscode.Range} resultRange 
   * @param {string} oldResult 
   */
  static of(name, flags, start, range, content, resultRange, oldResult) {
    return new EmbedJsSnippetRegion(
      'jssnippet', name, flags, start, range, content, content, resultRange, oldResult, true
    )
  }
  getFoldingRange() {
    return new FoldingRange(
      this.range.start.line - 1,
      this.resultRange.start.line + this.oldResult.split('\n').length - 1
    )
  }
  /**
   * @param {vscode.TextDocument} document 
   * @param {Range[]} rangesAccepter 
   * @param {Range[]} resultRangesAccepter 
   */
  getDecorationRange(document, rangesAccepter, resultRangesAccepter) {
    if (this.oldResult) {
      // attempt to remove empty lines
      const resultEndOffset = document.offsetAt(
        new Position(this.resultRange.start.line + this.oldResult.split('\n').length, 0)
      ) - 1
      const end = document.positionAt(resultEndOffset)
      resultRangesAccepter.push(this.resultRange.with({ end }))
      rangesAccepter.push(this.range.with({ end }))
    } else if (this.range.end.line > this.range.start.line) {
      rangesAccepter.push(shrinkBy1(document, this.range))
    }
  }
}

/**
 * @param {vscode.TextDocument} document 
 * @returns {EmbedJsRegion[]}
 */
function getJsRegions(document) {
  /** @type {EmbedJsRegion[]} */
  const res = []

  const full = document.getText()
  const lines = full.split('\n')
  outer:
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i]
    const jscb = line.match(jscbBeginRegex)
    if (jscb) {
      i++
      const start = document.offsetAt(new Position(i, 0))
      const name = jscb[jscbFlagKey + 1]?.trim() || null
      const flags = parseFlags(jscb[jscbFlagKey])
      let found = false
      while (i < lines.length && !(found = jscbEndRegex.test(lines[i]))) {
        i++
      }
      if (found) {
        let resultEndLine = i
        let resultStartLine = i
        while (true) {
          if (OUTPUT_REGEX.test(lines[resultStartLine - 1] ?? '')) {
            resultStartLine--
            continue
          } else if (!lines[resultStartLine - 1].trim()) {
            resultStartLine--
            resultEndLine = resultStartLine
            continue
          }
          break
        }
        const resultStart = document.offsetAt(new Position(resultStartLine, 0))
        const end = document.offsetAt(new Position(i, 0))
        const endPos = document.positionAt(end)
        const range = document.validateRange(new Range(document.positionAt(start), endPos))
        const content = full.slice(start, end)
        const code = full.slice(start, resultStart)
        const resultEnd = document.offsetAt(new Position(resultEndLine, 0))
        const resultRange = document.validateRange(new Range(document.positionAt(resultStart), document.positionAt(resultEnd)))
        const oldResult = full.slice(resultStart, resultEnd).replaceAll(OUTPUT_REGEX_MULTI, '')
        res.push(EmbedJsCodeblockRegion.of(name, flags, start, range, content, code, resultRange, oldResult))
      }
      continue outer
    }
    const jssp = line.match(jsspBeginRegex)
    if (jssp) {
      i++
      const start = document.offsetAt(new Position(i, 0))
      const name = jssp[jsspFlagKey + 1]?.trim() || null
      const flags = parseFlags(jssp[jsspFlagKey])
      let any = false
      while (i < lines.length && jsspWhileRegex.test(lines[i])) {
        any = true
        i++
      }
      if (any) {
        const codeEnd = document.offsetAt(new Position(i, 0))
        const endPos = document.positionAt(codeEnd)
        const range = document.validateRange(new Range(document.positionAt(start), endPos))
        const content = full.slice(start, codeEnd)
        while (OUTPUT_REGEX.test(lines[i] ?? '')) {
          i++
        }
        if (!lines[i].trim()) {
          i++
        }
        const resultEnd = document.offsetAt(new Position(i, 0))
        const resultRange = document.validateRange(new Range(endPos, document.positionAt(resultEnd)))
        const oldResult = full.slice(codeEnd, resultEnd).replaceAll(OUTPUT_REGEX_MULTI, '')
        res.push(EmbedJsSnippetRegion.of(name, flags, start, range, content, resultRange, oldResult))
      }
      i--
      continue outer
    }
  }
  return res
}

/**
 * @param {string | null | undefined} raw from regex capture
 * @returns {string[]?}
 */
function parseFlags(raw) {
  try {
    const split = raw?.trim().split(' ').filter(v => v)
    if (split?.length) {
      return split
    }
  } catch {}
  return null
}

/**
 * @param {vscode.TextDocument} doc 
 * @param {vscode.Range} range 
 */
function shrinkBy1(doc, range) {
  return range.with({ end: doc.positionAt(doc.offsetAt(range.end) - 1) })
}

module.exports = { getJsRegions, EmbedJsRegion }
