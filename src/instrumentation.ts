import type { Instrumentation } from 'next';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startTelemetry } = await import('@/app/api/_lib/telemetry');
    startTelemetry();
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { logEvent } = await import('@/app/api/_lib/telemetry');
    logEvent(
      'server.unhandled_error',
      {
        method: request.method,
        route: context.routePath,
        routeType: context.routeType,
        error: error instanceof Error ? error.name : 'unknown',
      },
      'error',
    );
  }
};
