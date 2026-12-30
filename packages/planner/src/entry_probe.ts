/**
 * Structured entry-page probe report feeding the blueprint and planner.
 *
 * The chat agent analyzes a local PageSnapshot with feature tools, records the
 * observed page role plus field/locator/pagination signals, and passes this
 * report into planning. Blueprint normalization uses the report to choose
 * between the standard transition -> landing framework and direct landing
 * collection.
 */

import { z } from 'zod'
import { PlanValidationError } from './schema.ts'
import {
  RESULT_TABLE_FIELD_TYPES,
  normalizeResultTableSchema,
  type ResultTableField,
  type ResultTableFieldType,
  type ResultTableSchema,
} from './result_schema.ts'

export const ENTRY_PAGE_ROLES = [
  'navigation',
  'transition',
  'landing',
  'unknown',
] as const
export type EntryPageRole = (typeof ENTRY_PAGE_ROLES)[number]

export interface EntryProbeField {
  name: string
  valueType: ResultTableFieldType
  description?: string
}

export interface EntryProbeReport {
  entryUrl: string
  finalUrl: string
  title: string
  snapshotId?: string
  pageRole: EntryPageRole
  confidence: number
  reasons: string[]
  loginRequired?: boolean
  /** Preferred CSS/XPath selectors for the list/transition data region. */
  transitionListSelectors?: string[]
  /** Preferred CSS/XPath selectors for the landing/detail content region. */
  landingContentSelectors?: string[]
  transitionFields?: EntryProbeField[]
  landingLocator?: {
    type: 'url' | 'id' | 'url_template' | 'selector'
    field?: string
    pattern?: string
  }
  pagination?: {
    mode: 'page' | 'offset' | 'cursor' | 'unknown' | 'none'
    param?: string
    nextUrlTemplate?: string
    hasMoreField?: string
  }
  sampleItems?: Array<Record<string, unknown>>
  navigationCandidates?: Array<{ title: string; url: string }>
  nextPageVerification?: {
    url: string
    pageRole: EntryPageRole | string
    transitionFields: string[]
    landingFields: string[]
  }
  plannerHints: {
    mainFlow: string
    needTransitionTable: boolean
    needResultTable: boolean
    needCollectedTable: boolean
    useApiFirst?: boolean
  }
  /** Optional candidate schema the agent may propose to the user. */
  resultSchemaCandidate?: ResultTableSchema
}

const probeFieldSchema = z.object({
  name: z.string().trim().min(1),
  valueType: z.enum(RESULT_TABLE_FIELD_TYPES),
  description: z.string().trim().min(1).optional(),
})

const resultSchemaCandidateSchema = z.object({
  tableId: z.string().trim().min(1).optional(),
  tableName: z.string().trim().min(1).default('结果表'),
  uniqueKey: z.array(z.string().trim().min(1)).min(1),
  fields: z.array(probeFieldSchema).min(1),
})

const entryProbeReportSchema = z.object({
  entryUrl: z.string().trim().min(1),
  finalUrl: z.string().trim().min(1).optional(),
  title: z.string().trim().optional(),
  snapshotId: z.string().trim().min(1).optional(),
  pageRole: z.enum(ENTRY_PAGE_ROLES),
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string().trim().min(1)).min(1),
  loginRequired: z.boolean().optional(),
  transitionListSelectors: z
    .array(z.string().trim().min(1))
    .max(10)
    .optional(),
  landingContentSelectors: z
    .array(z.string().trim().min(1))
    .max(10)
    .optional(),
  transitionFields: z.array(probeFieldSchema).optional(),
  landingLocator: z
    .object({
      type: z.enum(['url', 'id', 'url_template', 'selector']),
      field: z.string().trim().min(1).optional(),
      pattern: z.string().trim().min(1).optional(),
    })
    .optional(),
  pagination: z
    .object({
      mode: z.enum(['page', 'offset', 'cursor', 'unknown', 'none']),
      param: z.string().trim().min(1).optional(),
      nextUrlTemplate: z.string().trim().min(1).optional(),
      hasMoreField: z.string().trim().min(1).optional(),
    })
    .optional(),
  sampleItems: z
    .array(z.record(z.string(), z.unknown()))
    .max(20)
    .optional(),
  navigationCandidates: z
    .array(
      z.object({
        title: z.string().trim().min(1),
        url: z.string().trim().min(1),
      }),
    )
    .max(50)
    .optional(),
  nextPageVerification: z
    .object({
      url: z.string().trim().min(1),
      pageRole: z.string().trim().min(1),
      transitionFields: z.array(z.string().trim().min(1)).optional(),
      landingFields: z.array(z.string().trim().min(1)).optional(),
    })
    .optional(),
  plannerHints: z
    .object({
      mainFlow: z.string().trim().min(1).optional(),
      needTransitionTable: z.boolean().optional(),
      needResultTable: z.boolean().optional(),
      needCollectedTable: z.boolean().optional(),
      useApiFirst: z.boolean().optional(),
    })
    .optional(),
  resultSchemaCandidate: resultSchemaCandidateSchema.optional(),
})

function normalizeProbeFields(
  fields:
    | Array<{
        name: string
        valueType: string
        description?: string | undefined
      }>
    | undefined,
): EntryProbeField[] | undefined {
  if (fields === undefined) return undefined
  return fields.map((field) => ({
    name: field.name,
    valueType: field.valueType as ResultTableFieldType,
    ...(field.description !== undefined
      ? { description: field.description }
      : {}),
  }))
}

/** Validate and normalize an entry-page probe report. */
export function normalizeEntryProbeReport(input: unknown): EntryProbeReport {
  const parsed = entryProbeReportSchema.safeParse(input)
  if (!parsed.success) {
    throw new PlanValidationError(
      parsed.error.issues.map((issue) => {
        const path = issue.path.join('.') || 'entryProbeReport'
        return `${path}: ${issue.message}`
      }),
    )
  }
  const data = parsed.data
  const entryUrl = data.entryUrl
  const finalUrl = data.finalUrl ?? entryUrl
  const pageRole = data.pageRole
  const nextRole = data.nextPageVerification?.pageRole
  const defaultHints =
    pageRole === 'landing'
      ? {
          mainFlow: 'main → landing_collect',
          needTransitionTable: false,
          needResultTable: true,
          needCollectedTable: true,
        }
      : pageRole === 'navigation' && nextRole === 'landing'
        ? {
            mainFlow: 'main → landing_collect',
            needTransitionTable: false,
            needResultTable: true,
            needCollectedTable: true,
          }
        : {
            mainFlow: 'main → transition_collect → landing_collect',
            needTransitionTable: true,
            needResultTable: true,
            needCollectedTable: true,
          }
  const providedHints = data.plannerHints
  const plannerHints: EntryProbeReport['plannerHints'] = {
    mainFlow: providedHints?.mainFlow ?? defaultHints.mainFlow,
    needTransitionTable:
      providedHints?.needTransitionTable ??
      defaultHints.needTransitionTable,
    needResultTable:
      providedHints?.needResultTable ?? defaultHints.needResultTable,
    needCollectedTable:
      providedHints?.needCollectedTable ?? defaultHints.needCollectedTable,
    ...(providedHints?.useApiFirst !== undefined
      ? { useApiFirst: providedHints.useApiFirst }
      : {}),
  }
  let resultSchemaCandidate: ResultTableSchema | undefined
  if (data.resultSchemaCandidate !== undefined) {
    try {
      resultSchemaCandidate = normalizeResultTableSchema({
        ...data.resultSchemaCandidate,
        tableName: data.resultSchemaCandidate.tableName ?? '结果表',
      })
    } catch (error) {
      throw new PlanValidationError([
        `resultSchemaCandidate: ${
          error instanceof Error
            ? error.message.replace(/^invalid workflow plan:\s*/u, '')
            : String(error)
        }`,
      ])
    }
  }
  return {
    entryUrl,
    finalUrl,
    title: data.title ?? '',
    ...(data.snapshotId !== undefined ? { snapshotId: data.snapshotId } : {}),
    pageRole,
    confidence: data.confidence,
    reasons: [...data.reasons],
    ...(data.loginRequired !== undefined
      ? { loginRequired: data.loginRequired }
      : {}),
    ...(data.transitionListSelectors !== undefined
      ? { transitionListSelectors: [...data.transitionListSelectors] }
      : {}),
    ...(data.landingContentSelectors !== undefined
      ? { landingContentSelectors: [...data.landingContentSelectors] }
      : {}),
    ...(data.transitionFields !== undefined
      ? { transitionFields: normalizeProbeFields(data.transitionFields)! }
      : {}),
    ...(data.landingLocator !== undefined
      ? {
          landingLocator: {
            type: data.landingLocator.type,
            ...(data.landingLocator.field !== undefined
              ? { field: data.landingLocator.field }
              : {}),
            ...(data.landingLocator.pattern !== undefined
              ? { pattern: data.landingLocator.pattern }
              : {}),
          },
        }
      : {}),
    ...(data.pagination !== undefined
      ? {
          pagination: {
            mode: data.pagination.mode,
            ...(data.pagination.param !== undefined
              ? { param: data.pagination.param }
              : {}),
            ...(data.pagination.nextUrlTemplate !== undefined
              ? { nextUrlTemplate: data.pagination.nextUrlTemplate }
              : {}),
            ...(data.pagination.hasMoreField !== undefined
              ? { hasMoreField: data.pagination.hasMoreField }
              : {}),
          },
        }
      : {}),
    ...(data.sampleItems !== undefined
      ? { sampleItems: data.sampleItems }
      : {}),
    ...(data.navigationCandidates !== undefined
      ? { navigationCandidates: data.navigationCandidates }
      : {}),
    ...(data.nextPageVerification !== undefined
      ? {
          nextPageVerification: {
            url: data.nextPageVerification.url,
            pageRole: data.nextPageVerification.pageRole,
            transitionFields: data.nextPageVerification.transitionFields ?? [],
            landingFields: data.nextPageVerification.landingFields ?? [],
          },
        }
      : {}),
    plannerHints,
    ...(resultSchemaCandidate !== undefined ? { resultSchemaCandidate } : {}),
  }
}

/** True when the confirmed probe report calls for direct landing collection. */
export function probeExpectsLandingOnly(
  report: EntryProbeReport | undefined,
): boolean {
  if (report === undefined) return false
  // Landing-page entries and reports that explicitly forbid a transition
  // table use direct landing collection. Navigation pages may still use the
  // landing-only table set, but their workflow adds navigation steps before
  // collecting the landing page.
  return report.pageRole === 'landing' ||
    report.plannerHints.needTransitionTable === false
}

function inferFieldTypeFromValue(value: unknown): ResultTableFieldType {
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number'
  }
  if (Array.isArray(value)) return 'array'
  if (value !== null && typeof value === 'object') return 'object'
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/u.test(value)) {
    return 'datetime'
  }
  return 'string'
}

/**
 * Derive a result-table schema candidate from probe fields when the report
 * does not already include one. The user must still confirm it before planning.
 */
/** Remove the optional probe schema candidate once a result schema is confirmed. */
export function stripEntryProbeResultCandidate(
  report: EntryProbeReport,
): EntryProbeReport {
  if (report.resultSchemaCandidate === undefined) return report
  const { resultSchemaCandidate: _candidate, ...rest } = report
  return rest
}

export function resultSchemaCandidateFromProbe(
  report: EntryProbeReport,
): ResultTableSchema | undefined {
  if (report.resultSchemaCandidate !== undefined) {
    return report.resultSchemaCandidate
  }
  const fields: ResultTableField[] = []
  const addField = (field: EntryProbeField): void => {
    if (fields.some((item) => item.name === field.name)) return
    fields.push({
      name: field.name,
      valueType: field.valueType,
      ...(field.description !== undefined
        ? { description: field.description }
        : {}),
    })
  }
  for (const field of report.transitionFields ?? []) addField(field)
  for (const name of report.nextPageVerification?.landingFields ?? []) {
    addField({ name, valueType: 'string' })
  }
  if (fields.length === 0 && report.sampleItems !== undefined) {
    for (const row of report.sampleItems.slice(0, 5)) {
      for (const [name, value] of Object.entries(row)) {
        addField({ name, valueType: inferFieldTypeFromValue(value) })
      }
    }
  }
  if (fields.length === 0) return undefined
  const locatorField =
    report.landingLocator?.type !== 'selector' &&
    report.landingLocator?.field !== undefined &&
    fields.some((field) => field.name === report.landingLocator?.field)
      ? report.landingLocator.field
      : undefined
  const idLike = fields.find((field) =>
    /(^|[^a-z])id([^a-z]|$)|编号|编码/iu.test(field.name),
  )
  const landingField = fields.find((field) =>
    /落地页|详情地址|详情链接|url|链接|href/iu.test(field.name),
  )
  const uniqueKey =
    locatorField ?? idLike?.name ?? landingField?.name ?? fields[0]!.name
  return normalizeResultTableSchema({
    tableName: '结果表',
    uniqueKey: [uniqueKey],
    fields,
  })
}
