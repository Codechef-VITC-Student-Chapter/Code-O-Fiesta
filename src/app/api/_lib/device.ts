import { NextResponse, userAgent } from 'next/server';

import { getDeviceSettings } from '../_services/device.service';

export const DESKTOP_REQUIRED_CODE = 'DESKTOP_REQUIRED';
export const DESKTOP_REQUIRED_MESSAGE =
  'Rounds can only be attempted from a laptop or desktop computer. Please switch devices to continue.';

/**
 * True when the request comes from a phone or tablet. Reads the Client Hint
 * (Chromium browsers) and the user agent. A phone in "desktop site" mode can
 * hide from both; the round pages also check the device in the browser.
 */
export function isMobileRequest(headers: Headers): boolean {
  if (headers.get('sec-ch-ua-mobile') === '?1') return true;

  const { device } = userAgent({ headers });
  return device.type === 'mobile' || device.type === 'tablet' || device.type === 'wearable';
}

/**
 * Call at the top of every route that is part of attempting a round.
 * Returns a 403 response to send back, or null when the device is allowed.
 * The admin toggle is only read for phones and tablets, so computers cost no
 * extra database read.
 */
export async function blockMobileDevice(request: Request): Promise<NextResponse | null> {
  if (!isMobileRequest(request.headers)) return null;

  if (!(await getDeviceSettings()).blockMobileRounds) return null;

  return NextResponse.json(
    {
      // Routes in this app read either `error` or `message`; send both.
      error: DESKTOP_REQUIRED_MESSAGE,
      message: DESKTOP_REQUIRED_MESSAGE,
      code: DESKTOP_REQUIRED_CODE,
    },
    { status: 403 },
  );
}
