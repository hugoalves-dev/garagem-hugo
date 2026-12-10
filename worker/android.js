export const ANDROID_CALLBACK = 'dev.hugojava.garagem://auth';

const escape = value => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function cookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

/**
 * Login do app Android. O Google recusa login dentro de WebView, então o app abre esta rota numa Custom Tab.
 * O Cloudflare Access já autenticou a requisição antes dela chegar aqui; a página devolve o mesmo token do Access
 * ao app, que o grava como cookie CF_Authorization do WebView. O state aleatório do app volta junto, para o app
 * aceitar só o login que ele mesmo iniciou.
 */
export function androidLogin(request, url) {
  const state = url.searchParams.get('state');
  const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" };
  if (!state || !/^[A-Za-z0-9_-]{16,128}$/.test(state)) return new Response('Login do app inválido: parâmetro state ausente ou inválido.', { status: 400, headers });
  const token = request.headers.get('cf-access-jwt-assertion') || cookie(request, 'CF_Authorization');
  if (!token || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return new Response('Login do app disponível apenas com Cloudflare Access.', { status: 400, headers });
  const link = escape(ANDROID_CALLBACK + '#token=' + encodeURIComponent(token) + '&state=' + state);
  const page = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="refresh" content="0;url=' + link + '"><title>Garagem do Hugo</title></head>' +
    '<body style="font-family:system-ui,sans-serif;background:#101a18;color:#e7eee9;text-align:center;padding:48px 24px">' +
    '<p>Login concluído.</p><p><a href="' + link + '" style="display:inline-block;padding:12px 24px;border-radius:9px;background:#22765b;color:#fff;text-decoration:none">Voltar ao app Garagem</a></p></body></html>';
  return new Response(page, { headers });
}
