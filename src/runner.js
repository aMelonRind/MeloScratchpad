
const { TextEdit } = require('vscode')
const { Worker } = require('node:worker_threads')
const path = require('node:path')
const { getJsRegions } = require('./regions')

const OUTPUT_PREFIX = '//< '

/** @type {Worker?} */
let worker = null
let working = false
let workIdCounter = 0

/**
 * @param {vscode.TextDocument} document 
 * @returns {Promise<TextEdit[]>}
 */
async function runEmbedJs(document) {
  try {
    const regions = getJsRegions(document)
    const edits = await evaluate(regions)
    return [...edits.entries()]
      .map(([reg, str]) => TextEdit.replace(reg.resultRange, formatOutputs(`${str}`, reg.newLineAfter)))
  } catch (e) {
    console.error(e)
  }
  return Promise.resolve([])
}

/**
 * @param {string} output 
 * @param {boolean} newLineAfter 
 */
function formatOutputs(output, newLineAfter) {
  output = output.trim()
  if (output) {
    output = output.replaceAll(/^/gm, OUTPUT_PREFIX) + '\n'
  }
  if (newLineAfter) {
    output += '\n'
  }
  return output
}

/**
 * @param {EmbedJsRegion[]} regions 
 * @returns {Promise<Map<EmbedJsRegion, string>>}
 */
function evaluate(regions) {
  return new Promise((res, rej) => {
    if (working || !worker) {
      worker?.removeAllListeners()
      worker?.terminate()
      worker = new Worker(path.join(__dirname, 'worker.js'))
    }
    regions = regions
      .filter(reg => !reg.flags?.includes('disable'))
      .sort((a, b) => b.start - a.start)
    const currentWorker = worker
    const workId = ++workIdCounter

    /** @type {Map<EmbedJsRegion, string>} */
    const map = new Map()

    /** @type {WorkerData} */
    const req = { workId, regions: regions.map((reg, i) => reg.toSerializable(i)) }

    const onMessage = (/** @type {WorkerResponse} */ result) => {
      if (result.workId !== workId) return
      for (const { id, content } of result.edits) {
        map.set(regions[id], content)
      }
      res(map)
      removeAll()
    }

    const onError = (/** @type {unknown} */ err) => {
      rej(err)
      removeAll(true)
    }

    const onExit = (/** @type {unknown} */ code) => {
      rej(`Worker exited unexpectedly (${code})`)
      removeAll(true)
    }

    const removeAll = (terminate = false) => {
      currentWorker.off('message', onMessage)
      currentWorker.off('error', onError)
      currentWorker.off('exit', onExit)
      if (terminate) {
        if (workId === workIdCounter && currentWorker === worker) {
          worker.terminate()
          worker = null
        }
      }
    }

    currentWorker.on('message', onMessage)
    currentWorker.on('error', onError)
    currentWorker.on('exit', onExit)

    currentWorker.postMessage(req)

    setTimeout(() => rej('Timed out'), 60000)
  })
}

module.exports = { runEmbedJs }
