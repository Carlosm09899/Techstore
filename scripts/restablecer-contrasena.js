const token = new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
const formRestablecer = document.getElementById('formRestablecer');
const mensajeRestablecer = document.getElementById('mensajeRestablecer');
const linkVolverTienda = document.getElementById('linkVolverTienda');

if (window.location.hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
}

function mostrarMensajeRestablecer(mensaje, exitoso) {
    mensajeRestablecer.textContent = mensaje;
    mensajeRestablecer.className = `alert ${exitoso ? 'alert-success' : 'alert-danger'}`;
}

if (!/^[a-f0-9]{64}$/i.test(token)) {
    formRestablecer.classList.add('d-none');
    mostrarMensajeRestablecer('El enlace no es válido o ya venció. Solicita uno nuevo desde la tienda.', false);
} else {
    linkVolverTienda.classList.add('d-none');
}

formRestablecer.addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = document.getElementById('nuevaContrasena').value;
    const confirmarPassword = document.getElementById('confirmarContrasena').value;
    const boton = document.getElementById('btnGuardarContrasena');

    if (password !== confirmarPassword) {
        mostrarMensajeRestablecer('Las contraseñas no coinciden.', false);
        return;
    }

    boton.disabled = true;
    boton.textContent = 'Guardando...';
    mensajeRestablecer.classList.add('d-none');

    try {
        const respuesta = await fetch('/api/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, password })
        });
        const data = await respuesta.json();

        if (!respuesta.ok) {
            mostrarMensajeRestablecer(data.message || 'No se pudo restablecer la contraseña.', false);
            return;
        }

        mostrarMensajeRestablecer(data.message, true);
        formRestablecer.classList.add('d-none');
        linkVolverTienda.classList.remove('d-none');
    } catch (error) {
        mostrarMensajeRestablecer('No se pudo conectar con el servidor. Inténtalo de nuevo más tarde.', false);
    } finally {
        boton.disabled = false;
        boton.textContent = 'Guardar nueva contraseña';
    }
});
