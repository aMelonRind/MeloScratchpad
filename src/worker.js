
const parent = requireNonNull(require('node:worker_threads').parentPort)
const util = require('node:util')
const { NodeVM } = require('vm2')

const u32arr = Uint32Array.of(0)

/**
 * @template T
 * @param {T} obj 
 * @returns {T & {}}
 */
function requireNonNull(obj) {
  if (obj == null) {
    throw new Error('object is null')
  }
  return obj
}

parent.on('message', (/** @type {WorkerData} */ data) => {
  const { workId, regions } = data
  /** @type {SerializableEmbedJsRegion[]} */
  const globals = []
  /** @type {SerializableEmbedJsRegion[]} */
  const list = []
  /** @type {SerializableEmbedJsRegion[]} */
  const isolated = []

  for (const region of regions) {
    if (region.flags?.includes('isolate')) {
      isolated.push(region)
    } else if (region.flags?.includes('global')) {
      globals.push(region)
    } else {
      list.push(region)
    }
  }

  /** @type {WorkerResponse} */
  const res = {
    workId,
    edits: []
  }

  const edits = res.edits

  for (const isolate of isolated) {
    const res = runVM('', isolate.code).res.trim()
    if (res !== isolate.oldResult) {
      edits.push({ id: isolate.id, content: res })
    }
  }

  let globalCode = ''
  /** @type {string?} */
  let globalErred = null

  for (let i = 0; i < globals.length; i++) {
    const glob = globals[i]
    let res = ''
    if (globalErred) {
      res = 'Truncated evaluate: Error occurred in previous global code.\n'
    }
    const runResult = runVM(globalCode, glob.code, globals.slice(i + 1).map(v => v.code).join('\n\n'), true)
    res += runResult.res
    res = res.trim()
    if (runResult.err) {
      globalErred = glob.name || '<anonymous>'
    } else {
      globalCode += '\n\n' + glob.code
    }
    if (res !== glob.oldResult) {
      edits.push({ id: glob.id, content: res })
    }
  }

  for (const block of list) {
    let res = ''
    if (globalErred) {
      res = 'Truncated evaluate: Error occurred in global code.\n'
    }
    res += runVM(globalCode, block.code).res.trim()
    res = res.trim()
    if (res !== block.oldResult) {
      edits.push({ id: block.id, content: res })
    }
  }

  parent.postMessage(res)
})

/**
 * @param {string} globalCode 
 * @param {string} code 
 * @param {string} extra for hoisted functions
 * @returns {{ err: boolean, res: string }}
 */
function runVM(globalCode, code, extra = '', isGlobal = false) {
  let doLog = true
  /** @type {string[]} */
  const logs = []
  const enableLog = () => doLog = true
  if (globalCode) {
    doLog = false
    code = `
      try {
        ${globalCode}
        {
          ;void vm$enableLog();
          {
            ${code}
          }
        }
      } catch (e) {
        vm$error = e;
      }
    `
  }

  const vm = new NodeVM({
    console: 'redirect',
    timeout: 5000,
    sandbox: {
      ...getGlobals(),
      vm$enableLog: enableLog,
      vm$code: code,
      vm$return: undefined,
      vm$error: undefined
    }
  })
  vm.on('console.log', (...args) => doLog && logs.push(formatLog(...args)))
  vm.run(`try { vm$return = (() => { return eval(vm$code);\n${extra}})() } catch (e) { vm$error = e }`)
  const err = vm.getGlobal('vm$error')
  if (err != null && !doLog) {
    return {
      err: true,
      res: `Error while running ${isGlobal ? 'previous global' : 'global'} code:\n` + formatResult([], err)
    }
  }
  return {
    err: err != null,
    res: formatResult(logs, err ?? vm.getGlobal('vm$return'))
  }
}

/**
 * @param  {...any} args 
 * @returns {string}
 */
function formatLog(...args) {
  if (args.length === 1) {
    const v = args[0]
    if (typeof v === 'number' || typeof v === 'bigint') {
      return v.toLocaleString()
    }
  }
  return util.formatWithOptions({ numericSeparator: true }, ...args)
}

/**
 * @param {string[]} logs 
 * @param {any} ret 
 */
function formatResult(logs, ret) {
  if (ret instanceof Error) {
    logs.push(`${ret}`)
  }
  if (logs.length) {
    return logs.join('\n').trim()
  }
  if (typeof ret === 'number') {
    let res = ret.toLocaleString()
    const int = Math.trunc(ret)
    const sign = int < 0 ? '-' : ''
    const signnum = Math.abs(int).toString(16)
    const signed = `${sign}0x${signnum.padStart(Math.ceil(signnum.length / 2), '0')}`
    res += '  ' + signed
    if (int < 0) {
      u32arr[0] = int
      const unsignnum = u32arr[0].toString(16)
      const unsigned = `0x${unsignnum.padStart(8, '0')}`
      res += '  ' + unsigned
    }
    return res
  }
  return ret == null ? '' : `${ret}`
}

function getGlobals() {
  return {
    /**
     * @param {number} n 
     */
    tls(n) { return n.toLocaleString() },
    /**
     * @param {number[]} arr 
     * @returns 
     */
    sum(arr) { return arr.reduce((p, v) => p + v, 0) },
    /**
     * @param {number[]} arr 
     */
    sumtls(arr) { return arr.reduce((p, v) => p + v, 0).toLocaleString() }
  }
}
