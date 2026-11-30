const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const Module = require('node:module');

function cargarModuloFalso(ruta, exports) {
  const modulo = new Module(ruta);
  modulo.filename = ruta;
  modulo.loaded = true;
  modulo.exports = exports;
  require.cache[ruta] = modulo;
}

function obtenerHandler(router, ruta) {
  const capa = router.stack.find((item) => item.route?.path === ruta && item.route.methods.post);
  assert.ok(capa, `No se encontró la ruta POST ${ruta}`);
  return capa.route.stack[0].handle;
}

function crearResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test('solicita y consume un token de restablecimiento de un solo uso', async (t) => {
  const userPath = require.resolve('../models/user');
  const emailPath = require.resolve('../utils/sedEmails');
  const routesPath = require.resolve('../routes/authRoutes');
  const previousUserModule = require.cache[userPath];
  const previousEmailModule = require.cache[emailPath];
  const previousRoutesModule = require.cache[routesPath];
  const originalFetch = global.fetch;
  const previousBrevoKey = process.env.BREVO_API_KEY;
  const previousEmailFrom = process.env.EMAIL_FROM;
  const requestedEmails = [];
  const testUser = {
    _id: 'reset-user',
    email: 'reset@example.test',
    name: 'Test User',
    password: 'old-password-hash',
    async save() {}
  };

  const User = {
    async findOne(query) {
      if (query.email) return query.email === testUser.email ? testUser : null;
      if (query.passwordResetTokenHash !== testUser.passwordResetTokenHash) return null;
      return testUser.passwordResetTokenExpires > query.passwordResetTokenExpires.$gt
        ? testUser
        : null;
    },
    async updateOne() {
      return { modifiedCount: 1 };
    },
    async findOneAndUpdate(query, update) {
      if (query._id !== testUser._id
        || query.passwordResetTokenHash !== testUser.passwordResetTokenHash
        || testUser.passwordResetTokenExpires <= query.passwordResetTokenExpires.$gt) {
        return null;
      }

      Object.assign(testUser, update.$set);
      Object.keys(update.$unset).forEach((key) => delete testUser[key]);
      return testUser;
    }
  };

  cargarModuloFalso(userPath, User);
  cargarModuloFalso(emailPath, {
    sendVerificationEmail: async () => {},
    sendPasswordResetEmail: async (datos) => requestedEmails.push(datos)
  });

  try {
    const router = require('../routes/authRoutes');
    const solicitarRestablecimiento = obtenerHandler(router, '/forgot-password');
    const restablecerContrasena = obtenerHandler(router, '/reset-password');
    const request = (handler, body) => {
      const response = crearResponse();
      return handler({
        body,
        protocol: 'https',
        get: () => 'techstore.example'
      }, response).then(() => response);
    };

    const respuestaSolicitud = await request(solicitarRestablecimiento, { email: testUser.email });
    assert.equal(respuestaSolicitud.statusCode, 200);
    assert.match(respuestaSolicitud.body.message, /Si el correo está registrado/);
    assert.equal(requestedEmails.length, 1);
    assert.notEqual(testUser.passwordResetTokenHash, requestedEmails[0].token);
    assert.ok(testUser.passwordResetTokenExpires > new Date());

    const respuestaCorreoDesconocido = await request(solicitarRestablecimiento, { email: 'missing@example.test' });
    assert.equal(respuestaCorreoDesconocido.statusCode, respuestaSolicitud.statusCode);
    assert.deepEqual(respuestaCorreoDesconocido.body, respuestaSolicitud.body);
    assert.equal(requestedEmails.length, 1);

    const respuestaPasswordInvalida = await request(restablecerContrasena, {
      token: requestedEmails[0].token,
      password: 'weak'
    });
    assert.equal(respuestaPasswordInvalida.statusCode, 400);

    const nuevaPassword = 'StrongPass1!';
    const respuestaReset = await request(restablecerContrasena, {
      token: requestedEmails[0].token,
      password: nuevaPassword
    });
    assert.equal(respuestaReset.statusCode, 200);
    assert.equal(await bcrypt.compare(nuevaPassword, testUser.password), true);
    assert.equal(testUser.passwordResetTokenHash, undefined);
    assert.equal(testUser.passwordResetTokenExpires, undefined);

    const respuestaReutilizado = await request(restablecerContrasena, {
      token: requestedEmails[0].token,
      password: 'AnotherPass2!'
    });
    assert.equal(respuestaReutilizado.statusCode, 400);

    delete require.cache[emailPath];
    process.env.BREVO_API_KEY = 'test-api-key';
    process.env.EMAIL_FROM = 'sender@example.test';
    let solicitudBrevo;
    global.fetch = async (url, options) => {
      solicitudBrevo = { url, options };
      return { ok: true };
    };
    const { sendPasswordResetEmail } = require('../utils/sedEmails');
    await sendPasswordResetEmail({
      email: 'reset@example.test',
      name: '<Test & User>',
      token: 'ab'.repeat(32),
      baseUrl: 'https://techstore.example'
    });
    const correo = JSON.parse(solicitudBrevo.options.body);
    assert.equal(solicitudBrevo.url, 'https://api.brevo.com/v3/smtp/email');
    assert.match(correo.htmlContent, /&lt;Test &amp; User&gt;/);
    assert.ok(correo.htmlContent.includes(`restablecer-contrasena.html#token=${'ab'.repeat(32)}`));
  } finally {
    global.fetch = originalFetch;
    if (previousBrevoKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = previousBrevoKey;
    if (previousEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousEmailFrom;

    delete require.cache[routesPath];
    delete require.cache[userPath];
    delete require.cache[emailPath];
    if (previousRoutesModule) require.cache[routesPath] = previousRoutesModule;
    if (previousUserModule) require.cache[userPath] = previousUserModule;
    if (previousEmailModule) require.cache[emailPath] = previousEmailModule;
  }
});
