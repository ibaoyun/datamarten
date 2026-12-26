# @datamarten/skills

DataMarten AI workflow-authoring rules and planner prompt, shipped as a Cordis
plugin and as plain Markdown.

## Files

- `skills/workflow-authoring/SKILL.md` — the model-facing authoring skill.
- `prompts/workflow-authoring.md` — a planner/system prompt variant.
- `src/index.ts` — loaders and `registerDataMartenSkills(ctx)`.

## Harness

Add a profile row:

```yaml
- id: datamarten-skills
  name: "@datamarten/skills"
```

The plugin declares `inject = ['skills']` and registers
`datamarten-workflow-authoring` into the Host skill registry. Copy the
`skills/` and `prompts/` directories beside `lib/` when installing the package
outside the workspace.

## Code

```ts
import {
  loadWorkflowAuthoringSkill,
  loadWorkflowAuthoringPrompt,
  registerDataMartenSkills,
} from '@datamarten/skills'

const skill = await loadWorkflowAuthoringSkill()
const prompt = await loadWorkflowAuthoringPrompt()
```

The rules cover: read → catalog → plan → validate → apply(revision) → run →
inspect → repair; atomic preset nodes first; script for deterministic
transformation; agent nodes for open-ended steps.
