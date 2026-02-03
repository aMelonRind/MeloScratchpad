
const vscode = require('vscode')
const { ThemeColor } = vscode
const { getJsRegions } = require('./regions')

const EMBED_JS_DECO = vscode.window.createTextEditorDecorationType({
  backgroundColor: new ThemeColor('melosp.editor.embedjs.background'),
  isWholeLine: true
})

const EMBED_JS_RESULT_DECO = vscode.window.createTextEditorDecorationType({
  backgroundColor: new ThemeColor('melosp.editor.embedjs.result.background'),
  isWholeLine: true,
  rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
})

/** @type {NodeJS.Timeout?} */
let timeout = null

function activateDecorator() {
  vscode.workspace.onDidChangeTextDocument(e => {
    const editor = vscode.window.activeTextEditor
    if (e.document !== editor?.document) return
    triggerUpdate(editor)
  })
  vscode.window.onDidChangeActiveTextEditor(editor => {
    if (editor) triggerUpdate(editor)
  })
  vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('melosp.editor.embedjs')) {
      triggerUpdate(vscode.window.activeTextEditor)
    }
  })
  if (vscode.window.activeTextEditor) {
    triggerUpdate(vscode.window.activeTextEditor)
  }
}

/**
 * @param {vscode.TextEditor | undefined} editor 
 * @returns 
 */
function triggerUpdate(editor) {
  if (!editor || editor.document.languageId !== 'melosp') return
  if (timeout) clearTimeout(timeout)
  timeout = setTimeout(() => updateDecorations(editor), 100)
}

/**
 * @param {vscode.TextEditor} editor 
 */
function updateDecorations(editor) {
  if (!editor) return
  const doc = editor.document
  if (doc.languageId !== 'melosp') return
  const regs = getJsRegions(doc)
  /** @type {vscode.Range[]} */
  const ranges = []
  /** @type {vscode.Range[]} */
  const results = []
  for (const reg of regs) {
    reg.getDecorationRange(doc, ranges, results)
  }
  editor.setDecorations(EMBED_JS_DECO, ranges)
  editor.setDecorations(EMBED_JS_RESULT_DECO, results)
}

module.exports = { activateDecorator }
