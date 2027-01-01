// Opened from disk, the page has no site of its own to connect with, and Safari takes 'self' as any site.
// A second policy can only forbid more than the first one: from here on, no connection at all.
if (!['https:', 'http:'].includes(location.protocol)) {
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = "connect-src 'none'; manifest-src 'none'; worker-src blob:";
  document.head.append(meta);
}
