import { NextResponse, type NextRequest } from 'next/server'
import { ZodError, type ZodType } from 'zod'
import { validateCoworkToken } from '@/lib/cowork-auth'
import { CoworkApiError, jsonError } from '@/lib/cowork-api'
import { supabaseService } from '@/lib/supabase/service'
import type { Db } from '@/lib/agents/service'

/**
 * Shared plumbing for /api/cowork/agent* routes: the existing bearer check,
 * the existing error shape ({ error, ...details }), strict body parsing, and
 * the service-role client (only ever handed out here, inside route handlers).
 * Request bodies are never logged: action payloads may hold prospect details.
 */

export const agentDb = supabaseService as unknown as Db

export function unauthorised() {
  return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
}

/** Parse a JSON body against a strict schema. Bad JSON or an unknown field is a 400. */
export async function readBody<T>(request: NextRequest, schema: ZodType<T>): Promise<T> {
  const raw = await request.json().catch(() => {
    throw new CoworkApiError('Body must be JSON', 400)
  })
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CoworkApiError('Body must be a JSON object', 400)
  return schema.parse(raw)
}

export function agentError(error: unknown, fallback: string) {
  if (error instanceof ZodError) {
    const first = error.issues[0]
    const unknownKeys = error.issues.flatMap((i) => (i.code === 'unrecognized_keys' ? i.keys : []))
    return NextResponse.json(
      {
        error: unknownKeys.length
          ? `Unknown field(s): ${unknownKeys.join(', ')}`
          : first
            ? `${first.path.join('.') || 'body'}: ${first.message}`
            : 'Invalid request',
      },
      { status: 400 }
    )
  }
  if (!(error instanceof CoworkApiError)) {
    // Never echo an unexpected error: it could quote the request.
    return NextResponse.json({ error: fallback }, { status: 500 })
  }
  return jsonError(error, fallback)
}

export function guard(request: NextRequest): boolean {
  return validateCoworkToken(request)
}

/** Like readBody, but an empty body counts as {} (for endpoints whose fields are all optional). */
export async function readOptionalBody<T>(request: NextRequest, schema: ZodType<T>): Promise<T> {
  const text = await request.text()
  if (!text.trim()) return schema.parse({})
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new CoworkApiError('Body must be JSON', 400)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CoworkApiError('Body must be a JSON object', 400)
  return schema.parse(raw)
}
