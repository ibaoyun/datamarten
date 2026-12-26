import { describe, expect, it } from 'vitest'
import {
  MemoryWebApiStore,
  WebApiService,
} from '../src/webapi_service.ts'

describe('WebApiService', () => {
  it('creates providers and methods and cascades provider deletion', async () => {
    let sequence = 0
    const service = new WebApiService(
      new MemoryWebApiStore(),
      () => `id-${++sequence}`,
    )
    const provider = await service.createProvider({
      name: '公告服务',
      baseUrl: 'https://api.example.com',
      headers: { Authorization: 'Bearer token' },
    })
    expect(provider.id).toBe('id-1')
    const method = await service.createMethod({
      providerId: provider.id,
      name: 'search_notices',
      title: '搜索公告',
      httpMethod: 'GET',
      path: '/notices',
      inputParams: [
        {
          id: 'p1',
          name: 'page',
          valueType: 'integer',
          location: 'query',
          required: true,
          children: [],
        },
      ],
      outputParams: [
        { id: 'o1', name: 'list', valueType: 'array', children: [] },
      ],
    })
    expect(await service.getMethod(method.id)).toMatchObject({
      providerId: provider.id,
      title: '搜索公告',
      httpMethod: 'GET',
    })
    const updated = await service.updateMethod(method.id, {
      title: '公告搜索',
    })
    expect(updated.title).toBe('公告搜索')
    expect((await service.listMethods(provider.id)).length).toBe(1)

    expect(await service.deleteProvider(provider.id)).toBe(true)
    expect(await service.listMethods(provider.id)).toEqual([])
    expect(await service.getMethod(method.id)).toBeUndefined()
  })
})
