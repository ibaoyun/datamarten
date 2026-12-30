/**
 * Cross-node authoring policies shared by planning prompts and validators.
 *
 * Node-local documentation and constraints live on CapabilityDefinition;
 * workflow-wide selection policies live here instead of being duplicated in
 * chat prompts and skills.
 */
import type { EntryProbeReport } from './entry_probe.ts'

export class AuthoringPolicy {
  static candidateGuidance(): string {
    return '- Candidate capability cards include each node\'s documented parameters, constraints and when-not-to-use guidance; follow them.'
  }

  static websiteCollectionRules(): readonly string[] {
    return [
      '- Website collection defaults to Playwright browser nodes; use plain',
      '  http.request only for a confirmed simple stateless API that needs no',
      '  browser session, cookies, JS rendering, or anti-bot/browser fingerprint.',
      '  Do not default to http.request over Playwright for website collection.',
      '  Follow candidate capability cards for exact node parameters, constraints,',
      '  selector formats and when-not-to-use guidance.',
    ]
  }

  static dataNodeRules(): readonly string[] {
    return [
      '- Use data.* preset nodes for ordinary data shaping instead of script.run;',
      '  compose focused data capabilities where they fit and follow their cards.',
      '  Use script.run only when preset capabilities cannot express the required',
      '  complex transformation/loop/string logic or the user explicitly asks for',
      '  a script.',
    ]
  }

  static tableIdRules(): readonly string[] {
    return [
      '- When a table capability uses an existing table, its "table" input must',
      '  use the table id from Task tables; never invent a table id or leave it',
      '  empty. If no table exists, create it first. Follow each table capability',
      '  card for rows, keyFields, autoAddFields and clear/delete behavior.',
    ]
  }
}

export class WorkflowPolicy {
  static collectionRules(context: {
    readonly landingOnly: boolean
    readonly entryProbe?: EntryProbeReport | undefined
  }): readonly string[] {
    return [
    ...(context.landingOnly
      ? [
          '- For this full collection, the Entry page probe report expects direct landing collection (no transition table/workflow): main starts a new run by clearing the result table (data.table_clear, preserving schema) then calls landing_collect via workflow.run; landing_collect checks collected_marker existence by the result unique key with data.table_query (limit 1) and skips when count>0; otherwise opens the entry landing page URL(s) from report entryUrl/landingLocator via Playwright, collects rendered HTML, analyzes HTML with llm.complete, writes the complete result record to the result table (data.table_write, keyFields=uniqueKey, autoAddFields=false), then writes the identifier into collected_marker (autoAddFields=false). Do NOT create or read a transition table and do NOT add data.table_cursor_reset/data.table_read loops. Main must not call transition_collect. When Current workflow role is set, apply this rule only to the current role.',
          ...(context.entryProbe?.pageRole === 'navigation'
            ? [
                '- Entry page probe report says pageRole=navigation: the landing entry URL is a navigation page. First use Playwright to open entryUrl and follow navigationCandidates (stable menu/category/region/filter links or selectors) through navigation steps to reach the landing page; pure navigation pages store no data and create no tables. Do not extract business fields from the navigation page. After reaching the landing page, check collected_marker, collect landing HTML, analyze with llm.complete, write result table and collected_marker.',
              ]
            : []),
          '- Concrete direct landing collected check: data.table_query the collected_marker table with conditions [{ field: "<result uniqueKey field>", operator: "equals", value: "<entry identifier or $nodeId/field reference>" }] and limit 1; flow.if(left "$node-query-collected/count", operator "greaterThan", right 0) skips when already collected; otherwise open the entry landing URL, analyze HTML with llm.complete, write the complete result row, then write the identifier to collected_marker.',
        ]
      : [
          '- For a full multi-stage collection, follow the Workflow blueprint workflow roles exactly: main starts a new run by clearing the result table (data.table_clear, preserving schema) then calls the transition/list collection workflow via workflow.run; transition_collect processes transition pages in batches (open and collect rendered HTML, analyze HTML with llm.complete into one batch of transition records, shape rows, write the transition table), then immediately calls the landing collection workflow via workflow.run, then clears the transition table (data.table_clear) before the next batch; landing_collect resets the transition table cursor (data.table_cursor_reset), reads one transition row (data.table_read with moveCursor=true), ends when found=false or row is empty, checks collected_marker existence by the result unique key with data.table_query and skips rows that already exist, otherwise opens the landing page via Playwright, collects rendered HTML, analyzes HTML with llm.complete, merges transition fields and landing fields by the unique key into the confirmed result schema, writes the result table, writes the unique key identifier into collected_marker, and loops back to read the next row. Main must NOT call the landing workflow directly, and transition/landing workflows must implement only their own responsibilities. When Current workflow role is set, apply this rule only to the current role.',
          ...(context.entryProbe?.pageRole === 'navigation'
            ? [
                '- Entry page probe report says pageRole=navigation: pure navigation pages store no data; at the start of transition_collect plan navigation/menu/region/filter steps using navigationCandidates to reach the transition/list page, then continue the batch transition -> landing flow. Do not create business tables for pure navigation pages.',
              ]
            : []),
          ...(context.entryProbe?.plannerHints.useApiFirst === true
            ? [
                '- Probe hints useApiFirst=true: when the captured JSON list/detail endpoint supplies the needed fields, prefer browser.playwright.request reusing the task browser session; still keep the transition/landing table lifecycle rules.',
              ]
            : []),
        ]),
    '- Collected status is existence-based only: query collected_marker for the unique key; exactly one matching row means already collected, so skip opening the landing page and skip writing the result; never use a business status field value as the collected marker. After writing the result, write the identifier (prefer a data ID, otherwise the landing URL) into collected_marker. collected_marker is long-lived and is never cleared together with result or transition tables.',
    '- The result table stores complete target records for the current collection run. Main clears it with data.table_clear at the start of every new run (preserve schema); landing writes only confirmed result schema fields (prefer data.table_write with autoAddFields=false) and merges transition + landing fields without overwriting existing transition fields with empty/null landing values.',
    ...(context.landingOnly
      ? [
          '- Use the Entry page probe report entryUrl/landingLocator to choose landing URL(s), landingFields for LLM extraction, and pagination/nextPageVerification hints when present; confirmed result schema fields remain the write contract.',
        ]
      : [
          '- The transition table is only the current batch queue of rows ready for landing collection: transition-page fields + landing URL or data sufficient to construct the landing URL + result unique key. Transition workflow writes one batch, immediately runs the landing workflow, and clears the transition table after the landing workflow returns. Never use the transition table for long-term history or collected status.',
          ...(context.entryProbe?.transitionFields !== undefined
            ? [
                `- Use the probe report transitionFields for the transition table where they fit: ${JSON.stringify(context.entryProbe.transitionFields)}.`,
              ]
            : []),
          ...(context.entryProbe?.landingLocator !== undefined
            ? [`- Landing locator from probe report: ${JSON.stringify(context.entryProbe.landingLocator)}.`]
            : []),
          ...(context.entryProbe?.pagination !== undefined
            ? [`- Pagination hints from probe report: ${JSON.stringify(context.entryProbe.pagination)}.`]
            : []),
          '- Table traversal loop standard: reset cursor first (data.table_cursor_reset), then repeatedly read one row (data.table_read with moveCursor=true). data.table_read outputs found and row; end traversal when found=false or row is empty/null. Build branches with flow.if and route using connections with sourceSlotId "true"/"false"; connect the processed branch back to the read-one step to form the cycle. Do not simulate traversal with data.table_query offsets or read the whole table at once.',
          '- Concrete loop wiring pattern: reset step -> read step -> flow.if(left "$node-read/found", operator "isTrue"): true branch continues processing, false branch ends; after processing (or skipping an already-collected row) connect the last node back to the read step (sourceSlotId "out", targetSlotId "in"). The reset step runs once before the first read and is not inside the loop.',
          '- Concrete collected existence check: after read found=true, data.table_query the collected_marker table with conditions [{ field: "<result uniqueKey field>", operator: "equals", value: "$node-read/row/<result uniqueKey field>" }] and limit 1; flow.if(left "$node-query-collected/count", operator "greaterThan", right 0). The true branch skips to the next read; the false branch opens and collects the landing page.',
        ]),
    '- Concrete complete record write: build one object containing all confirmed result table fields (merge the transition row fields when a transition row exists, e.g. "$node-read/row/...", with the LLM structured landing fields, e.g. "$node-llm/structured/..."), write it with data.table_write (keyFields = result uniqueKey, autoAddFields=false), then write the unique key identifier to collected_marker with data.table_write (autoAddFields=false).',
    '- Transition-page and landing-page field extraction defaults to LLM analysis of rendered HTML: use llm.complete with the page HTML injected through prompt variables, a prompt describing the requested fields, and an outputSchema for structured JSON output read from the structured field. Do not use Playwright ariaSnapshot or element refs as the extraction plan.',
    ]
  }
}
