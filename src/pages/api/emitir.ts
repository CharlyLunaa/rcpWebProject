import type { APIRoute } from 'astro';
import { Redis } from '@upstash/redis';
import crypto from 'node:crypto';
import { obtenerUsuarioSesion } from './login';

export const prerender = false;

const foliosEmisor: Record<string, string> = {
  'Derek Santiago Araújo Martínez': 'D-0027083526',
  'Eduardo Villalba Torres': 'D-0027085226',
};

const emisoresPermitidos = [
  'Derek Santiago Araújo Martínez',
  'Eduardo Villalba Torres',
  'Juan Carlos Ortega López',
  'Betsaida Galilea Clemente',
];

const tiposPermitidos = [
  'Asistente',
  'Organizador',
  'Coordinador',
  'Instructor',
  'Instructor adjunto',
  'Instructor en formación',
];

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    // 1. Verificar sesión mediante cookie rcp_session
    const usuarioActual = obtenerUsuarioSesion(cookies.get('rcp_session')?.value || '');
    if (!usuarioActual) {
      return new Response(
        JSON.stringify({ error: 'Sesión no válida o expirada. Vuelve a iniciar sesión.' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 2. Validaciones de datos
    const body = await request.json();
    const {
      titular,
      idPersonal,
      tipo,
      curso,
      cursoOtro,
      emision,
      vigencia,
      prestador,
      emisor,
      emisoresOtros,
      emisorOtroNombre,
      emisorOtroFolio,
      lugar,
    } = body;

    const titularLimpio = String(titular ?? '').trim().toUpperCase();
    const idPersonalLimpio = String(idPersonal ?? '').trim();
    const tipoLimpio = String(tipo ?? '').trim();
    const cursoSeleccionado = String(curso ?? '').trim();
    const cursoOtroLimpio = String(cursoOtro ?? '').trim();
    const cursoLimpio = cursoSeleccionado === 'Otro'
      ? cursoOtroLimpio
      : cursoSeleccionado;
    const prestadorLimpio = String(prestador ?? '').trim();
    const emisoresLimpios = [...new Set(
      (Array.isArray(emisor) ? emisor : [emisor])
        .map((valor: unknown) => String(valor ?? '').trim())
        .filter(Boolean),
    )];
    const emisoresOtrosRecibidos = Array.isArray(emisoresOtros)
      ? emisoresOtros
      : emisorOtroNombre
        ? [{ nombre: emisorOtroNombre, folioEmisor: emisorOtroFolio }]
        : [];
    const emisoresOtrosLimpios = emisoresOtrosRecibidos.map((valor: unknown) => {
      if (typeof valor !== 'object' || valor === null) {
        return { nombre: '', folioEmisor: '' };
      }
      const emisorPersonalizado = valor as Record<string, unknown>;
      return {
        nombre: String(emisorPersonalizado.nombre ?? '').trim(),
        folioEmisor: String(emisorPersonalizado.folioEmisor ?? '').trim(),
      };
    });
    const lugarLimpio = String(lugar ?? '').trim();

    const cursosPermitidos = [
      'Reanimación cardiopulmonar (RCP) Básica',
      'Soporte Vital Básico (BLS)',
      'Reanimación Cardiopulmonar (RCP) Avanzada',
      'Soporte Vital Cardiovascular Avanzado',
      'Electrocardiografía',
      'Reanimación Neonatal (NRP)',
      'Reanimación Neonatal',
      'Soporte Vital Avanzado en Trauma',
      'Primeros Auxilios',
    ];

    if (titularLimpio.length < 3 || !idPersonalLimpio || !tipoLimpio || !prestadorLimpio || !cursoLimpio || emisoresLimpios.length === 0 || !lugarLimpio) {
      return new Response(
        JSON.stringify({ error: 'Verifica que todos los campos obligatorios estén completos y que el nombre tenga mínimo 3 caracteres' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!tiposPermitidos.includes(tipoLimpio)) {
      return new Response(
        JSON.stringify({ error: 'Selecciona un tipo de participación válido' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!emisoresLimpios.every((nombre: string) => nombre === 'Otro' || emisoresPermitidos.includes(nombre))) {
      return new Response(
        JSON.stringify({ error: 'Selecciona uno o más emisores válidos' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (
      emisoresLimpios.includes('Otro')
      && (
        emisoresOtrosLimpios.length === 0
        || emisoresOtrosLimpios.some(({ nombre }) => !nombre)
      )
    ) {
      return new Response(
        JSON.stringify({ error: 'Ingresa el nombre de cada otro emisor' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (
      cursoSeleccionado === 'Otro'
        ? !cursoOtroLimpio
        : !cursosPermitidos.includes(cursoSeleccionado)
    ) {
      return new Response(
        JSON.stringify({ error: 'Selecciona un curso válido' }),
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
    const emisores = emisoresLimpios
      .filter((nombre: string) => nombre !== 'Otro')
      .map((nombre: string) => ({
        nombre,
        folioEmisor: foliosEmisor[nombre] ?? null,
      }));
    if (emisoresLimpios.includes('Otro')) {
      for (const emisorPersonalizado of emisoresOtrosLimpios) {
        if (!emisores.some(({ nombre }) => nombre === emisorPersonalizado.nombre)) {
          emisores.push({
            nombre: emisorPersonalizado.nombre,
            folioEmisor: emisorPersonalizado.folioEmisor || null,
          });
        }
      }
    }

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const payload = JSON.stringify({
      folio,
      titular: titularLimpio,
      idPersonal: idPersonalLimpio,
      tipo: tipoLimpio,
      curso: cursoLimpio,
      emision,
      vigencia,
      prestador: prestadorLimpio,
      emisores,
      lugar: lugarLimpio,
    });
    const sign = crypto.createSign('SHA256');
    sign.update(payload);
    sign.end();

    const registro = {
      folio,
      titular: titularLimpio,
      idPersonal: idPersonalLimpio,
      tipo: tipoLimpio,
      curso: cursoLimpio,
      emision,
      vigencia,
      prestador: prestadorLimpio,
      emisores,
      lugar: lugarLimpio,
      emitidoPor: usuarioActual, 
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