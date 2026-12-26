import { randomUUID } from 'node:crypto'
import {
  webApiDocumentSchema,
  webApiMethodSchema,
  webApiProviderSchema,
  type WebApiDocument,
  type WebApiMethod,
  type WebApiParam,
  type WebApiProvider,
} from '@datamarten/core'

export interface WebApiStore {
  read(): Promise<WebApiDocument>
  write(document: WebApiDocument): Promise<void>
}

export class MemoryWebApiStore implements WebApiStore {
  private document: WebApiDocument = { providers: [], methods: [] }

  async read(): Promise<WebApiDocument> {
    return structuredClone(this.document)
  }

  async write(document: WebApiDocument): Promise<void> {
    this.document = structuredClone(document)
  }
}

function assertWebApiReservedParams(
  inputParams: readonly WebApiParam[],
  outputParams: readonly WebApiParam[],
): void {
  if (
    inputParams.some(
      (param) => param.name === 'method' || param.name === 'timeoutSeconds',
    )
  ) {
    throw new Error(
      'WebAPI input parameter names "method" and "timeoutSeconds" are reserved',
    )
  }
  if (outputParams.some((param) => param.name === 'response')) {
    throw new Error('WebAPI output parameter name "response" is reserved')
  }
}

export class WebApiService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly store: WebApiStore,
    private readonly idFactory: () => string = randomUUID,
  ) {}

  async list(): Promise<WebApiDocument> {
    return this.store.read()
  }

  async listMethods(providerId?: string): Promise<WebApiMethod[]> {
    const document = await this.store.read()
    return providerId == null
      ? document.methods
      : document.methods.filter((method) => method.providerId === providerId)
  }

  async getMethod(id: string): Promise<WebApiMethod | undefined> {
    return (await this.store.read()).methods.find((method) => method.id === id)
  }

  async createProvider(
    input: Partial<WebApiProvider> & { name: string },
  ): Promise<WebApiProvider> {
    return this.mutate((document) => {
      const now = new Date().toISOString()
      const provider = webApiProviderSchema.parse({
        id: input.id ?? this.idFactory(),
        name: input.name,
        baseUrl: input.baseUrl,
        description: input.description,
        headers: input.headers ?? {},
        createdAt: now,
        updatedAt: now,
      })
      if (document.providers.some((item) => item.id === provider.id)) {
        throw new Error(`WebAPI provider "${provider.id}" already exists`)
      }
      document.providers.push(provider)
      return provider
    })
  }

  async updateProvider(
    id: string,
    patch: Partial<WebApiProvider>,
  ): Promise<WebApiProvider> {
    return this.mutate((document) => {
      const index = document.providers.findIndex((item) => item.id === id)
      if (index < 0) throw new Error(`WebAPI provider "${id}" does not exist`)
      const current = document.providers[index]!
      const next = webApiProviderSchema.parse({
        ...current,
        ...patch,
        id,
        updatedAt: new Date().toISOString(),
      })
      document.providers[index] = next
      return next
    })
  }

  async deleteProvider(id: string): Promise<boolean> {
    return this.mutate((document) => {
      const index = document.providers.findIndex((item) => item.id === id)
      if (index < 0) return false
      document.providers.splice(index, 1)
      document.methods = document.methods.filter(
        (method) => method.providerId !== id,
      )
      return true
    })
  }

  async createMethod(
    input: Partial<WebApiMethod> & {
      providerId: string
      name: string
    },
  ): Promise<WebApiMethod> {
    return this.mutate((document) => {
      if (
        !document.providers.some((provider) => provider.id === input.providerId)
      ) {
        throw new Error(
          `WebAPI provider "${input.providerId}" does not exist`,
        )
      }
      assertWebApiReservedParams(
        input.inputParams ?? [],
        input.outputParams ?? [],
      )
      const now = new Date().toISOString()
      const method = webApiMethodSchema.parse({
        id: input.id ?? this.idFactory(),
        providerId: input.providerId,
        name: input.name,
        title: input.title,
        description: input.description,
        httpMethod: input.httpMethod ?? 'GET',
        path: input.path ?? '',
        contentType: input.contentType ?? 'application/json',
        inputParams: input.inputParams ?? [],
        outputParams: input.outputParams ?? [],
        createdAt: now,
        updatedAt: now,
      })
      if (document.methods.some((item) => item.id === method.id)) {
        throw new Error(`WebAPI method "${method.id}" already exists`)
      }
      document.methods.push(method)
      return method
    })
  }

  async updateMethod(
    id: string,
    patch: Partial<WebApiMethod>,
  ): Promise<WebApiMethod> {
    return this.mutate((document) => {
      const index = document.methods.findIndex((item) => item.id === id)
      if (index < 0) throw new Error(`WebAPI method "${id}" does not exist`)
      const current = document.methods[index]!
      const providerId = patch.providerId ?? current.providerId
      if (
        !document.providers.some((provider) => provider.id === providerId)
      ) {
        throw new Error(`WebAPI provider "${providerId}" does not exist`)
      }
      assertWebApiReservedParams(
        patch.inputParams ?? current.inputParams,
        patch.outputParams ?? current.outputParams,
      )
      const next = webApiMethodSchema.parse({
        ...current,
        ...patch,
        id,
        providerId,
        updatedAt: new Date().toISOString(),
      })
      document.methods[index] = next
      return next
    })
  }

  async deleteMethod(id: string): Promise<boolean> {
    return this.mutate((document) => {
      const index = document.methods.findIndex((item) => item.id === id)
      if (index < 0) return false
      document.methods.splice(index, 1)
      return true
    })
  }

  private mutate<T>(
    apply: (document: WebApiDocument) => T,
  ): Promise<T> {
    const next = this.queue.then(async () => {
      const document = webApiDocumentSchema.parse(await this.store.read())
      const result = apply(document)
      await this.store.write(document)
      return result
    })
    this.queue = next.catch(() => undefined)
    return next
  }
}
