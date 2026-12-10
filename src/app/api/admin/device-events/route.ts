import { requireAdmin } from '@/app/api/_lib/authorization';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { listDeviceEvents } from '@/app/api/_services/device.service';

export const dynamic = 'force-dynamic';

// Newest device events (blocked second logins, device switches, admin
// sign-outs) for the admin notifications and the Integrity page.
export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    return successResponse({ events: await listDeviceEvents(50) });
  } catch (error) {
    return errorResponse(error);
  }
}
