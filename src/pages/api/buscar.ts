import type { APIRoute } from 'astro';
import { Redis } from '@upstash/redis';
import { obtenerUsuarioSesion } from './login';

export const prerender = false;

type Certificado = {
  folio: string;
  titular: string;
  idPersonal: string;
  tipo: string;
  curso: string;
  emision: string;
  vigencia: string;
  prestador: string;
  emisores: { nombre: string; folioEmisor: string | null }[];
  lugar: string;
  emitidoPor: string;
  publicKey: string;
  firma: string;
  creadoEn: string;
};

function normalizarTexto(valor: string) {
  return valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export const GET: APIRoute = async ({ request, cookies }) => {
  let usuarioActual: string | null;
  try {
    usuarioActual = obtenerUsuarioSesion(cookies.get('rcp_session')?.value || '');
  } catch {
    usuarioActual = null;
  }
  if (!usuarioActual) {
    return new Response(JSON.stringify({ error: 'Sesión no válida o expirada' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const consulta = new URL(request.url).searchParams.get('q')?.trim() || '';
  if (consulta.length < 2) {
    return new Response(JSON.stringify({ error: 'La búsqueda debe tener al menos 2 caracteres' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const url = import.meta.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = import.meta.env.UPSTASH_REDIS_REST_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    return new Response(JSON.stringify({ error: 'Faltan credenciales de Upstash Redis en el servidor' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const redis = new Redis({ url, token });
    const folios = await redis.smembers<string[]>('certificados:folios');
    const registros = folios.length
      ? await redis.mget<(Certificado | null)[]>(...folios.map((folio) => `cert:${folio}`))
      : [];
    const terminoNormalizado = normalizarTexto(consulta);
    const certificados = registros
      .filter((certificado): certificado is Certificado => certificado !== null)
      .filter((certificado) =>
        [certificado.titular, certificado.folio, certificado.idPersonal]
          .some((campo) => normalizarTexto(campo || '').includes(terminoNormalizado)),
      )
      .sort((a, b) => Date.parse(b.creadoEn) - Date.parse(a.creadoEn));

    return new Response(JSON.stringify(certificados), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Error al buscar certificados:', error);
    return new Response(JSON.stringify({ error: 'Error interno al buscar certificados en Redis' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
