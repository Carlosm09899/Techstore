const sendVerificationEmail = async ({ email, name, token, baseUrl }) => {
  const verificationUrl = `${(process.env.API_URL || baseUrl || 'http://localhost:3000').replace(/\/$/, '')}/api/auth/verify-email/${token}`;
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      sender: { name: 'TechStore', email: process.env.EMAIL_FROM },
      to: [{ email, name }],
      subject: 'Verifica tu cuenta de TechStore',
      htmlContent: `<p>Hola ${name},</p><p>Gracias por crear tu cuenta. Confirma tu correo haciendo clic en el siguiente enlace:</p><p><a href="${verificationUrl}">Verificar mi correo</a></p>`
    })
  });

  if (!response.ok) {
    const errorDetails = await response.text();
    console.error('Brevo rechazó el correo:', response.status, errorDetails);
    throw new Error(`Brevo rechazó el correo (${response.status})`);
  }
};

function escaparHTML(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (caracter) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  }[caracter]));
}

const sendPasswordResetEmail = async ({ email, name, token, baseUrl }) => {
  if (!process.env.BREVO_API_KEY || !process.env.EMAIL_FROM) {
    throw new Error('La configuración de correo de Brevo está incompleta');
  }

  const siteUrl = (process.env.API_URL || baseUrl || 'http://localhost:3000').replace(/\/$/, '');
  const resetUrl = `${siteUrl}/restablecer-contrasena.html#token=${encodeURIComponent(token)}`;
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      sender: { name: 'TechStore', email: process.env.EMAIL_FROM },
      to: [{ email, name }],
      subject: 'Restablece tu contraseña de TechStore',
      textContent: `Hola ${name}, solicita el restablecimiento de tu contraseña en este enlace: ${resetUrl}. El enlace vence en 30 minutos. Si no solicitaste este cambio, ignora este correo.`,
      htmlContent: `<p>Hola ${escaparHTML(name)},</p><p>Recibimos una solicitud para restablecer la contraseña de tu cuenta de TechStore.</p><p><a href="${resetUrl}">Crear una nueva contraseña</a></p><p>Este enlace vence en 30 minutos. Si no solicitaste este cambio, ignora este correo.</p>`
    })
  });

  if (!response.ok) {
    const errorDetails = await response.text();
    console.error('Brevo rechazó el correo de restablecimiento:', response.status, errorDetails);
    throw new Error(`Brevo rechazó el correo (${response.status})`);
  }
};

module.exports = { sendVerificationEmail, sendPasswordResetEmail };