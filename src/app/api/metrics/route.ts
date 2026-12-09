import {
  isMetricsRequestAuthorized,
  refreshJudge0Health,
  renderMetrics,
} from '@/app/api/_lib/telemetry';
import { getJudge0Workers } from '@/lib/judge0';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = process.env.METRICS_TOKEN;
  if (!token) return new Response('Not found', { status: 404 });

  if (!isMetricsRequestAuthorized(request.headers.get('authorization'), token)) {
    return new Response('Unauthorized', {
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer' },
    });
  }

  await refreshJudge0Health(getJudge0Workers);
  const { body, contentType } = await renderMetrics();

  return new Response(body, {
    headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' },
  });
}
