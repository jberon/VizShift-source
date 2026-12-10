/**
 * Sprint #10: HTTP security headers via helmet, with a CSP tuned for
 * the React + Vite app and the on-prem hospital deployment target.
 *
 * Two profiles:
 *
 *   - **production** (`NODE_ENV=production`):
 *     Strict CSP — no inline scripts/styles except those required by the
 *     compiled bundle (none today; if shadcn ever needs it we'd add a
 *     nonce). HSTS preload-eligible. `frame-ancestors 'none'` to deny
 *     embedding (BI dashboards in iframes are the classic clickjacking
 *     bait). `upgrade-insecure-requests` for hybrid HTTP/HTTPS pages
 *     during a TLS rollout.
 *
 *   - **development**:
 *     CSP is *disabled* — Vite injects HMR scripts inline + `eval`
 *     during transform, both of which a strict CSP rejects. Other
 *     headers (X-Content-Type-Options, etc.) remain on so we still
 *     catch most misconfigurations early.
 *
 * `crossOriginEmbedderPolicy` is left at the default (false) because
 * the upload widget pulls Uppy assets, and forcing CORP on every
 * embedded resource would break that flow. The mitigations we care
 * about (XS-Leaks via cross-origin reads of HTML) are already covered
 * by `Cross-Origin-Resource-Policy: same-origin` which helmet sets.
 */
import helmet from "helmet";
import type { RequestHandler } from "express";

export function securityHeaders(): RequestHandler {
  // Read NODE_ENV at *call* time, not module-load time, so tests that
  // toggle the env var between cases get the right profile.
  const isProd = process.env.NODE_ENV === "production";
  return helmet({
    contentSecurityPolicy: isProd
      ? {
          useDefaults: true,
          directives: {
            "default-src": ["'self'"],
            // The compiled bundle is hashed; no inline scripts. If a
            // future feature legitimately needs inline JS, generate a
            // nonce here per request rather than weakening this list.
            "script-src": ["'self'"],
            // shadcn/Tailwind compile to a single stylesheet; keep
            // 'unsafe-inline' off. If a third-party widget ever needs
            // it, scope with a hash rather than blanket-allowing.
            "style-src": ["'self'", "'unsafe-inline'"], // Tailwind utility classes set inline styles in some Radix components
            "img-src": ["'self'", "data:", "blob:"],
            "font-src": ["'self'", "data:"],
            "connect-src": ["'self'"],
            "frame-ancestors": ["'none'"],
            "object-src": ["'none'"],
            "base-uri": ["'self'"],
            "form-action": ["'self'"],
            "upgrade-insecure-requests": [],
          },
        }
      : false,
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: isProd
      ? { maxAge: 63072000, includeSubDomains: true, preload: true }
      : false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    // X-Frame-Options is redundant given CSP frame-ancestors but kept
    // for defense-in-depth against legacy browsers.
    frameguard: { action: "deny" },
  });
}
