/**
 * DataMarten AI workflow-authoring skill and planner prompt.
 *
 * The Markdown files ship with the package so a Harness Host or another agent
 * runtime can register the same rules without copying prompts.
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-skill'

export const WORKFLOW_AUTHORING_SKILL_NAME = 'datamarten-workflow-authoring'

/** Cordis plugin name. */
export const name = 'datamarten-skills'

/** The skill registry this plugin contributes to. */
export const inject = ['skills'] as const

/** Mount the DataMarten orchestration skill into the Host skill registry. */
export async function apply(ctx: Context): Promise<void> {
  await registerDataMartenSkills(ctx)
}

const HERE = dirname(fileURLToPath(import.meta.url))
const SKILL_PATH = resolveAsset('skills/workflow-authoring/SKILL.md')
const PROMPT_PATH = resolveAsset('prompts/workflow-authoring.md')

function resolveAsset(relative: string): string {
  for (const base of [HERE, join(HERE, '..'), join(HERE, '..', '..')]) {
    const candidate = join(base, relative)
    if (existsSync(candidate)) return candidate
  }
  return join(HERE, '..', relative)
}

/** Parsed Markdown skill. */
export interface DataMartenSkill {
  name: string
  description: string
  whenToUse?: string
  content: string
  path: string
}

/** Read and parse the workflow-authoring skill. */
export async function loadWorkflowAuthoringSkill(): Promise<DataMartenSkill> {
  const text = await readFile(SKILL_PATH, 'utf8')
  const { attributes, body } = parseFrontmatter(text)
  const name = attributes.name ?? WORKFLOW_AUTHORING_SKILL_NAME
  const description = attributes.description
  if (description === undefined || description.length === 0) {
    throw new Error(`skill "${name}" is missing a description`)
  }
  return {
    name,
    description,
    ...(attributes.whenToUse !== undefined
      ? { whenToUse: attributes.whenToUse }
      : {}),
    content: body.trim(),
    path: SKILL_PATH,
  }
}

/** Read the planner/system prompt. */
export async function loadWorkflowAuthoringPrompt(): Promise<string> {
  return (await readFile(PROMPT_PATH, 'utf8')).trim()
}

/**
 * Register the DataMarten skill in the calling skills scope.
 * @returns an unregister disposer, or a no-op when no skills service exists.
 */
export async function registerDataMartenSkills(
  ctx: Context,
): Promise<() => void> {
  const skills = ctx.get('skills')
  if (skills == null) return () => {}
  const skill = await loadWorkflowAuthoringSkill()
  return skills.register({
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
    content: skill.content,
    path: skill.path,
    source: 'bundled',
  })
}

function parseFrontmatter(rawText: string): {
  attributes: Record<string, string>
  body: string
} {
  const text = rawText.replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return { attributes: {}, body: text }
  const end = text.indexOf('\n---\n', 4)
  if (end < 0) return { attributes: {}, body: text }
  const header = text.slice(4, end)
  const body = text.slice(end + 5)
  const attributes: Record<string, string> = {}
  for (const line of header.split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line)
    if (match != null) {
      attributes[match[1]!] = match[2]!.trim()
    }
  }
  return { attributes, body }
}
