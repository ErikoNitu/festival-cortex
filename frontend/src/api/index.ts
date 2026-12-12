import type { CortexApi } from './client'
import { createHttpApi } from './http'
import { createMockApi } from './mock/mockApi'
import { createHybridApi } from './twin'

const mode = (import.meta.env.VITE_API_MODE as string | undefined) ?? 'mock'

export const api: CortexApi =
  mode === 'http'
    ? createHttpApi(import.meta.env.VITE_API_URL ?? 'http://localhost:8000', import.meta.env.VITE_WS_URL ?? 'ws://localhost:8000/ws')
    : mode === 'hybrid'
      ? createHybridApi(import.meta.env.VITE_TWIN_URL ?? '/twin/')
      : createMockApi()

export * from './types'
export type { CortexApi } from './client'
