import type { APIRoute } from 'astro';
import { Redis } from '@upstash/redis';
import crypto from 'node:crypto';
import { generarTokenSesion } from './login';

export const prerender = false;

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    // 1. Verificar sesión mediante cookie rcp_session
    const adminUser = import.meta.env.ADMIN_USER || process.env.ADMIN_USER;
    const adminSecret = import.meta.env.ADMIN_SECRET || process.env.ADMIN_SECRET;

    if (!adminUser || !adminSecret) {
      return new Response(
        JSON.stringify({ error: 'Falta configurar ADMIN_USER o ADMIN_SECRET en el servidor' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const sessionCookie = cookies.get('rcp_session')?.value || '';
    const tokenEsperado = generarTokenSesion(adminUser, adminSecret);

    const bufA = Buffer.from(sessionCookie);
    const bufB = Buffer.from(tokenEsperado);
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      return new Response(
        JSON.stringify({ error: 'Sesión no válida o expirada. Vuelve a iniciar sesión.' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 2. Validaciones de datos
    const body = await request.json();
    const { titular, idPersonal, curso, emision, vigencia, prestador } = body;

    const titularLimpio = String(titular ?? '').trim().toUpperCase();
    const idLimpio = String(idPersonal ?? '').trim().toUpperCase();
    const cursoLimpio = String(curso ?? '').trim();
    const prestadorLimpio = String(prestador ?? '').trim();

    if (titularLimpio.length < 3 || idLimpio.length < 3 || !cursoLimpio || !prestadorLimpio) {
      return new Response(
        JSON.stringify({ error: 'Verifica que todos los campos obligatorios estén completos (mínimo 3 caracteres en nombre e ID)' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const regexFecha = /^\d{4}-\d{2}-\d{2}$/;
    if (!regexFecha.test(String(emision)) || !regexFecha.test(String(vigencia))) {
      return new Response(
        JSON.stringify({ error: 'El formato de las fechas no es válido (YYYY-MM-DD)' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const fechaEmision = new Date(`${emision}T00:00:00`);
    const fechaVigencia = new Date(`${vigencia}T00:00:00`);
    if (isNaN(fechaEmision.getTime()) || isNaN(fechaVigencia.getTime()) || fechaVigencia <= fechaEmision) {
      return new Response(
        JSON.stringify({ error: 'La fecha de vigencia debe ser posterior a la fecha de emisión' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 3. Conexión a Upstash Redis
    const url = import.meta.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL;
    const token = import.meta.env.UPSTASH_REDIS_REST_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

    if (!url || !token) {
      return new Response(
        JSON.stringify({ error: 'Faltan credenciales de Upstash Redis en el servidor' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const redis = new Redis({ url, token });

    // 4. Generar folio y firma digital
    const anio = new Date().getFullYear();
    const sufijo = crypto.randomBytes(3).toString('hex').toUpperCase();
    const folio = `RCP-${anio}-${sufijo}`;

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const payload = JSON.stringify({
      folio,
      titular: titularLimpio,
      idPersonal: idLimpio,
      curso: cursoLimpio,
      emision,
      vigencia,
      prestador: prestadorLimpio,
    });
    const sign = crypto.createSign('SHA256');
    sign.update(payload);
    sign.end();

    const registro = {
      folio,
      titular: titularLimpio,
      idPersonal: idLimpio,
      curso: cursoLimpio,
      emision,
      vigencia,
      prestador: prestadorLimpio,
      publicKey: `ECDSA-P256: ${publicKey.toString('base64')}`,
      firma: sign.sign(privateKey, 'base64'),
      creadoEn: new Date().toISOString(),
    };

    await redis.set(`cert:${folio}`, registro);
    await redis.sadd('certificados:folios', folio);

    return new Response(JSON.stringify(registro), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Error al emitir certificado:', error);
    return new Response(JSON.stringify({ error: 'Error interno al guardar en Redis' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};