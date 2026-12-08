import type { Instrumentation } from 'next'

/**
 * Every unhandled error in a page render, route handler, server action or
 * middleware lands here. It is stored in app_errors and emailed to Rob (one
 * email per distinct error per hour). See lib/monitoring and docs/RELIABILITY.md.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') {
    console.error('[monitoring] edge error', context.routePath, error)
    return
  }
  const { reportError } = await import('@/lib/monitoring/errors')
  await reportError(error, {
    source: context.routeType === 'action' ? 'action' : 'request',
    route: context.routePath || request.path,
    meta: { method: request.method, routeType: context.routeType, router: context.routerKind },
  })
}
