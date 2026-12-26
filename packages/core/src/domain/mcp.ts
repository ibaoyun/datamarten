import { z } from 'zod'

export const mcpTransportSchema = z.enum(['stdio', 'http', 'sse'])
export type McpTransport = z.infer<typeof mcpTransportSchema>

export const mcpServerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  transport: mcpTransportSchema.default('stdio'),
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  cwd: z.string().optional(),
  env: z.record(z.string(), z.string()).default({}),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
  toolAllowlist: z.array(z.string()).default([]),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})
export type McpServer = z.infer<typeof mcpServerSchema>

export const mcpAnnotationsSchema = z.object({
  readOnlyHint: z.boolean().optional(),
  destructiveHint: z.boolean().optional(),
  idempotentHint: z.boolean().optional(),
  openWorldHint: z.boolean().optional(),
})
export type McpAnnotations = z.infer<typeof mcpAnnotationsSchema>

export const mcpToolSchema = z.object({
  serverId: z.string().min(1),
  name: z.string().min(1),
  title: z.string().optional(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  annotations: mcpAnnotationsSchema.optional(),
  schemaHash: z.string().optional(),
  fetchedAt: z.string().optional(),
})
export type McpTool = z.infer<typeof mcpToolSchema>

export const mcpDocumentSchema = z.object({
  servers: z.array(mcpServerSchema).default([]),
  tools: z.array(mcpToolSchema).default([]),
})
export type McpDocument = z.infer<typeof mcpDocumentSchema>

export interface McpCallResult {
  isError: boolean
  content: unknown[]
  structuredContent?: unknown
  text: string
}
