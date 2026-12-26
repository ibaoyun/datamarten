import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import {
  loadWorkflowAuthoringPrompt,
  loadWorkflowAuthoringSkill,
  registerDataMartenSkills,
  WORKFLOW_AUTHORING_SKILL_NAME,
} from '../src/index.ts'

describe('DataMarten orchestration rules', () => {
  it('loads the workflow-authoring skill', async () => {
    const skill = await loadWorkflowAuthoringSkill()
    expect(skill.name).toBe(WORKFLOW_AUTHORING_SKILL_NAME)
    expect(skill.description).toContain('DataMarten')
    expect(skill.whenToUse).toContain('workflow')
    expect(skill.content).toContain('the task and workflow')
    expect(skill.content).toContain('expectedRevision')
    expect(skill.content).toContain('dm_read_workflow')
    expect(skill.content).toContain('dm_apply_commands')
    expect(skill.content).toContain('dm_author_plan')
    expect(skill.content).toContain('expectedRevision')
    expect(skill.path).toContain('SKILL.md')
  })

  it('loads the planner prompt', async () => {
    const prompt = await loadWorkflowAuthoringPrompt()
    expect(prompt).toContain('workflow planner')
    expect(prompt).toContain('atomic command batch')
  })

  it('registers the skill into the calling skills service', async () => {
    const registered: unknown[] = []
    const ctx = new Context()
    ctx.provide('skills', {
      register: (skill: unknown) => {
        registered.push(skill)
        return () => {}
      },
    } as never)

    const dispose = await registerDataMartenSkills(ctx)
    expect(typeof dispose).toBe('function')
    expect(registered).toEqual([
      expect.objectContaining({
        name: WORKFLOW_AUTHORING_SKILL_NAME,
        description: expect.stringContaining('DataMarten'),
      }),
    ])
  })

  it('is a no-op without a skills service', async () => {
    const dispose = await registerDataMartenSkills(new Context())
    expect(typeof dispose).toBe('function')
    dispose()
  })
})
