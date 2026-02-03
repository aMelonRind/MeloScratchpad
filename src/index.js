
const vscode = require('vscode')
const { activateDecorator } = require('./decorator')
const { getJsRegions } = require('./regions')
const { runEmbedJs } = require('./runner')
const { runInlayMath } = require('./inlaymath')

/**
 * @param {vscode.ExtensionContext} context 
 */
function activate(context) {
  // console.log('[melosp] Activating Melo Scratchpad Language Extension')
  vscode.workspace.onWillSaveTextDocument(e => {
    if (e.reason !== vscode.TextDocumentSaveReason.Manual) return
    if (e.document.languageId !== 'melosp') return
    const promise = runEmbedJs(e.document)
    promise.catch(e => {
      console.log('[melosp] getOutputEdits failed: ', e)
    })

    e.waitUntil(promise)
  })

  vscode.languages.registerInlayHintsProvider({ language: 'melosp' }, {
    provideInlayHints(doc, range, token) {
      return runInlayMath(doc, range)
    }
  })

  vscode.languages.registerFoldingRangeProvider({ language: 'melosp' }, {
    provideFoldingRanges(doc, cxt, token) {
      return getJsRegions(doc).map(reg => reg.getFoldingRange()).filter(v => v != null)
    }
  })

  activateDecorator()
}

function deactivate() {}

module.exports = { activate, deactivate }
