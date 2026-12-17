import type { APIRoute } from 'astro';
import crypto from 'node:crypto';

export const prerender = false;

function sonIguales(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function getSessionSecret() {
  return import.meta.env.SESSION_SECRET || process.env.SESSION_SECRET || '';
}

function getUsuarios(): Record<string, string> {
  const raw = import.meta.env.ADMIN_USERS || process.env.ADMIN_USERS || '{}';
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function crearCookieSesion(usuario: string) {
  const secret = getSessionSecret();
  const firma = crypto.createHmac('sha256', secret).update(`session:${usuario}`).digest('hex');
  return `${encodeURIComponent(usuario)}.${firma}`;
}

export function obtenerUsuarioSesion(cookieValue: string): string | null {
  const secret = getSessionSecret();
  if (!secret || !cookieValue || !cookieValue.includes('.')) return null;

  const [usuarioCodificado, firmaRecibida] = cookieValue.split('.');
  const usuario = decodeURIComponent(usuarioCodificado);
  const usuarios = getUsuarios();
  if (!usuario || !firmaRecibida || !(usuario in usuarios)) return null;

  const firmaEsperada = crypto
    .createHmac('sha256', secret)
    .update(`session:${usuario}`)
    .digest('hex');

  return sonIguales(firmaRecibida, firmaEsperada) ? usuario : null;
}

export const POST: APIRoute = async ({ request, cookies }) => {
  const usuarios = getUsuarios();
  const secret = getSessionSecret();

  if (!secret || Object.keys(usuarios).length === 0) {
    return new Response(
      JSON.stringify({ error: 'Faltan ADMIN_USERS o SESSION_SECRET en el servidor' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const { usuario, clave } = await request.json();
  const usuarioLimpio = String(usuario ?? '').trim();
  const claveGuardada = usuarioLimpio ? usuarios[usuarioLimpio] : undefined;

  if (!claveGuardada || !clave || !sonIguales(String(clave), claveGuardada)) {
    return new Response(
      JSON.stringify({ error: 'Usuario o contraseña incorrectos' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  cookies.set('rcp_session', crearCookieSesion(usuarioLimpio), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: import.meta.env.PROD,
    maxAge: 60 * 60 * 8, // 8 horas de sesión
  });

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

export const DELETE: APIRoute = async ({ cookies }) => {
  cookies.delete('rcp_session', { path: '/' });
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
};