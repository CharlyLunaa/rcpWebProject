import type { APIRoute } from 'astro';
import { Redis } from '@upstash/redis';
import { obtenerUsuarioSesion } from './login';

export const prerender = false;

function respuesta(error: string, status: number) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const DELETE: APIRoute = async ({ request, cookies }) => {
  let usuarioActual: string | null;
  try {
    usuarioActual = obtenerUsuarioSesion(cookies.get('rcp_session')?.value || '');
  } catch {
    usuarioActual = null;
  }
  if (!usuarioActual) {
    return respuesta('Sesión no válida o expirada. Vuelve a iniciar sesión.', 401);
  }

  try {
    const body = await request.json() as Record<string, unknown>;
    const folio = String(body.folio ?? '').trim();
    if (!folio) {
      return respuesta('Falta el folio del certificado que se eliminará', 400);
    }

    const url = import.meta.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL;
    const token = import.meta.env.UPSTASH_REDIS_REST_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) {
      return respuesta('Faltan credenciales de Upstash Redis en el servidor', 500);
    }

    const redis = new Redis({ url, token });
    const certificado = await redis.get(`cert:${folio}`);
    if (!certificado) {
      return respuesta('No se encontró el certificado', 404);
    }

    await redis.del(`cert:${folio}`);
    await redis.srem('certificados:folios', folio);

    return new Response(JSON.stringify({ ok: true, folio }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Error al eliminar certificado:', error);
    return respuesta('Error interno al eliminar el certificado de Redis', 500);
  }
};
