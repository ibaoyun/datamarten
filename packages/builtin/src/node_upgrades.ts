import {
  NodeUpgradeRegistry,
  findParamChild,
  removeParamChild,
  type NodeInstance,
  type ParamNode,
} from '@datamarten/core'
import type { NodeMigrationOutcome } from '@datamarten/core'

interface SplitPath {
  directory: string
  filename: string
}

function splitLegacyOutputPath(raw: string): SplitPath {
  const value = raw.trim()
  if (value.length === 0) return { directory: '', filename: '' }
  const normalized = value.replace(/\\/gu, '/')
  const index = normalized.lastIndexOf('/')
  if (index < 0) return { directory: '', filename: value }
  return {
    directory: value.slice(0, index + 1).trim(),
    filename: value.slice(index + 1).trim(),
  }
}

function splitFfmpegOutputFile(node: NodeInstance): NodeMigrationOutcome {
  const legacy = findParamChild(node.input, 'outputFile')
  if (legacy === undefined) return {}
  const legacyValue =
    typeof legacy.value === 'string' ? legacy.value.trim() : ''
  const split = splitLegacyOutputPath(legacyValue)
  const keepLegacyRef = legacy.ref !== undefined
  if (keepLegacyRef) {
    legacy.visible = false
  } else {
    removeParamChild(node.input, 'outputFile')
  }
  const pathChild = findParamChild(node.input, 'path')
  const filenameChild = findParamChild(node.input, 'filename')
  const additions: ParamNode[] = []
  if (pathChild === undefined) {
    additions.push({
      id: `${node.id}-path`,
      name: 'path',
      valueType: 'string',
      children: [],
      ...(split.directory.length > 0 ? { value: split.directory } : {}),
    })
  } else if (pathChild.value === undefined && split.directory.length > 0) {
    pathChild.value = split.directory
  }
  if (filenameChild === undefined) {
    additions.push({
      id: `${node.id}-filename`,
      name: 'filename',
      valueType: 'string',
      children: [],
      ...(split.filename.length > 0 ? { value: split.filename } : {}),
    })
  } else if (
    filenameChild.value === undefined &&
    split.filename.length > 0
  ) {
    filenameChild.value = split.filename
  }
  if (additions.length > 0) {
    const anchor = node.input.children.findIndex(
      (child) => child.name === 'inputFile' || child.name === 'url',
    )
    const index = anchor >= 0 ? anchor + 1 : 0
    node.input.children.splice(index, 0, ...additions)
  }
  return {}
}

/** Versioned migrations for built-in capabilities. */
export function createBuiltinNodeUpgrades(): NodeUpgradeRegistry {
  const registry = new NodeUpgradeRegistry()
  for (const typeKey of [
    'ffmpeg.transcode',
    'ffmpeg.trim',
    'ffmpeg.extract_audio',
    'ffmpeg.gif',
    'ffmpeg.download',
  ]) {
    registry.register({
      typeKey,
      latestVersion: 2,
      description: '拆分输出文件路径为保存目录和文件名',
      steps: [
        {
          from: 1,
          to: 2,
          description: 'outputFile → path + filename',
          migrate: (node) => splitFfmpegOutputFile(node),
        },
      ],
    })
  }
  return registry
}
