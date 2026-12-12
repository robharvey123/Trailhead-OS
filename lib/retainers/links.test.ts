import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveRetainerLinks } from './links'

function fakeClient(projects: Record<string, string | null>): SupabaseClient {
  return {
    from: () => ({
      select: () => ({
        eq: (_col: string, id: string) => ({
          maybeSingle: async () => ({ data: id in projects ? { engagement_id: projects[id] } : null, error: null }),
        }),
      }),
    }),
  } as unknown as SupabaseClient
}

describe('resolveRetainerLinks', () => {
  it('fills a blank engagement from the project', async () => {
    expect(await resolveRetainerLinks(fakeClient({ p1: 'e1' }), { project_id: 'p1' })).toEqual({ engagement_id: 'e1', project_id: 'p1' })
  })
  it('keeps an engagement that was picked', async () => {
    expect(await resolveRetainerLinks(fakeClient({ p1: 'e1' }), { engagement_id: 'e2', project_id: 'p1' })).toEqual({ engagement_id: 'e2', project_id: 'p1' })
  })
  it('leaves a standalone project without an engagement', async () => {
    expect(await resolveRetainerLinks(fakeClient({ p1: null }), { project_id: 'p1' })).toEqual({ engagement_id: null, project_id: 'p1' })
  })
  it('treats empty strings as none', async () => {
    expect(await resolveRetainerLinks(fakeClient({}), { engagement_id: '', project_id: '' })).toEqual({ engagement_id: null, project_id: null })
  })
})
