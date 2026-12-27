// El Worker sólo sirve la pantalla de acceso y los íconos. Los videos quedan en la LAN.
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!['/', '/index.html', '/assets/icon.png', '/assets/wordmark.png'].includes(pathname)) {
      return new Response('Not found', { status: 404 });
    }
    const response = new Response((await env.ASSETS.fetch(request)).body, {
      headers: { 'Content-Type': pathname.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache' },
    });
    return response;
  },
};
