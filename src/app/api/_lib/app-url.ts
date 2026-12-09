/**
 * Base URL used for links in outgoing emails. Set APP_URL in production
 * (e.g. https://hackday.example.com) — behind a proxy the request URL can be
 * an internal address.
 */
export function getAppUrl(request: Request): string {
  return (process.env.APP_URL || new URL(request.url).origin).replace(/\/+$/, '');
}

/**
 * Site URL for links that prove something, such as email verification. Never
 * taken from the request in production: the Host header is attacker-controlled,
 * so a forged one would email a victim a link to someone else's server.
 * Returns null when it can't be trusted.
 */
export function getTrustedAppUrl(request: Request): string | null {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  return process.env.NODE_ENV === 'production' ? null : getAppUrl(request);
}

export function getLoginUrl(request: Request): string {
  return `${getAppUrl(request)}/login`;
}
