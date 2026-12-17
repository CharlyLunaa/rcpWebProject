import type { APIRoute } from 'astro';
import crypto from 'node:crypto';

export const prerender = false;

export const generarTokenSesion = (user: string, secret: string) => {
  return crypto.createHmac('sha256', secret).update(`session:${user}`).digest('hex');
};

function sonIguales(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export const POST: APIRoute = async ({ request, cookies }) => {
  const adminUser = import.meta.env.ADMIN_USER || process.env.ADMIN_USER;
  const adminSecret = import.meta.env.ADMIN_SECRET || process.env.ADMIN_SECRET;

  if (!adminUser || !adminSecret) {
    return new Response(
      JSON.stringify({ error: 'Faltan ADMIN_USER o ADMIN_SECRET en el servidor' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const { usuario, clave } = await request.json();

  if (!usuario || !clave || !sonIguales(String(usuario), adminUser) || !sonIguales(String(clave), adminSecret)) {
    return new Response(
      JSON.stringify({ error: 'Usuario o contraseña incorrectos' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const token = generarTokenSesion(adminUser, adminSecret);

  cookies.set('rcp_session', token, {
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