import { z } from 'zod'

export const webApiParamLocationSchema = z.enum([
  'query',
  'header',
  'path',
  'body',
])

export type WebApiParamLocation = z.infer<typeof webApiParamLocationSchema>

export const webApiParamTypeSchema = z.enum([
  'string',
  'integer',
  'number',
  'boolean',
  'object',
  'array',
  'datetime',
])

export interface WebApiParam {
  id: string
  name: string
  title?: string | undefined
  valueType: z.infer<typeof webApiParamTypeSchema>
  location?: WebApiParamLocation | undefined
  required?: boolean | undefined
  description?: string | undefined
  defaultValue?: unknown
  children: WebApiParam[]
}

export const webApiParamSchema: z.ZodType<WebApiParam> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    title: z.string().optional(),
    valueType: webApiParamTypeSchema,
    location: webApiParamLocationSchema.optional(),
    required: z.boolean().optional(),
    description: z.string().optional(),
    defaultValue: z.unknown().optional(),
    children: z.array(webApiParamSchema).default([]),
  }),
)

export const webApiProviderSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  baseUrl: z.string().optional(),
  description: z.string().optional(),
  headers: z.record(z.string(), z.string()).default({}),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})

export type WebApiProvider = z.infer<typeof webApiProviderSchema>

export const webApiMethodSchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  name: z.string().min(1),
  title: z.string().optional(),
  description: z.string().optional(),
  httpMethod: z
    .enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
    .default('GET'),
  path: z.string().default(''),
  contentType: z.string().default('application/json'),
  inputParams: z.array(webApiParamSchema).default([]),
  outputParams: z.array(webApiParamSchema).default([]),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})

export type WebApiMethod = z.infer<typeof webApiMethodSchema>

export const webApiDocumentSchema = z.object({
  providers: z.array(webApiProviderSchema).default([]),
  methods: z.array(webApiMethodSchema).default([]),
})

export type WebApiDocument = z.infer<typeof webApiDocumentSchema>
