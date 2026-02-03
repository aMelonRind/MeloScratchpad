
namespace vscode {
  export * from 'vscode'
}

type EmbedJsRegionType = 'jscodeblock' | 'jssnippet'

type EmbedJsRegionFlag = 'global' | 'isolate' | 'disable'

type EmbedJsRegion = import('./regions').EmbedJsRegion

type SerializableEmbedJsRegion = {
  id: number
  name: string | null
  type: EmbedJsRegionType
  flags?: (EmbedJsRegionFlag | (string & {}))[] | null
  code: string
  oldResult: string
}

type WorkerData = {
  workId: number
  regions: SerializableEmbedJsRegion[]
}

type WorkerResponse = {
  workId: number
  edits: { id: number; content: string} []
}
