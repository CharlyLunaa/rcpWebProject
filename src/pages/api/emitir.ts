import type { APIRoute } from 'astro';
import { Redis } from '@upstash/redis';
import crypto from 'node:crypto';

export const prerender = false;

// Lee automáticamente UPSTASH_REDIS_REST_URL y UPSTASH_REDIS_REST_TOKEN
const redis = new Redis({
  url: import.meta.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL,
  token: import.meta.env.UPSTASH_REDIS_REST_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});

export const POST: APIRoute = async ({ request }) => {
  try {
    const { titular, idPersonal, curso, emision, vigencia, prestador } = await request.json();

    if (!titular || !idPersonal || !curso || !emision || !vigencia || !prestador) {
      return new Response(JSON.stringify({ error: 'Faltan campos obligatorios' }), { status: 400 });
    }

    const anio = new Date().getFullYear();
    const sufijo = crypto.randomBytes(3).toString('hex').toUpperCase();
    const folio = `RCP-${anio}-${sufijo}`;

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });

    const payload = JSON.stringify({ folio, titular, idPersonal, curso, emision, vigencia, prestador });
    const sign = crypto.createSign('SHA256');
    sign.update(payload);
    sign.end();

    const registro = {
      folio,
      titular: titular.trim().toUpperCase(),
      idPersonal: idPersonal.trim().toUpperCase(),
      curso,
      emision,
      vigencia,
      prestador,
      publicKey: `ECDSA-P256: ${publicKey.toString('base64')}`,
      firma: sign.sign(privateKey, 'base64'),
      creadoEn: new Date().toISOString()
    };

    await redis.set(`cert:${folio}`, registro);
    await redis.sadd('certificados:folios', folio);

    return new Response(JSON.stringify(registro), {
      status: 201,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    console.error('Error al emitir certificado:', error);
    return new Response(JSON.stringify({ error: 'Error interno al guardar en Redis' }), { status: 500 });
  }
};