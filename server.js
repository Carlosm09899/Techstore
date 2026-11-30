app.post('/api/orders', async (req, res) => {
  try {
    const userId = obtenerIdUsuario(req, res);
    if (!userId) return;

    const { items, envio, metodoPago, paymentId, transactionId, couponId } = req.body;
    const metodoPagoSeleccionado = String(metodoPago || 'Paynet').trim() || 'Paynet';
    const metodosPagoPermitidos = ['Paynet', 'Tarjeta', 'PayPal'];

    if (!Array.isArray(items) || items.length === 0 || !envio || typeof envio !== 'object') {
      return res.status(400).json({ message: 'El carrito y los datos de envío son obligatorios' });
    }
    if (!metodosPagoPermitidos.includes(metodoPagoSeleccionado)) {
      return res.status(400).json({ message: 'El método de pago no es válido' });
    }

    if (metodoPagoSeleccionado === 'Tarjeta') {
      if (!process.env.STRIPE_SECRET_KEY || !String(paymentId || '').trim()) {
        return res.status(402).json({ message: 'El pago con tarjeta no ha sido confirmado' });
      }
      const session = await proveedorRequest(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(paymentId)}?expand[]=payment_intent`, {
        headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` }
      });
      if (session.payment_status !== 'paid'
        || String(session.metadata?.userId || '') !== String(userId)
        || (session.payment_intent && typeof session.payment_intent === 'object' && session.payment_intent.status !== 'succeeded')) {
        return res.status(402).json({ message: 'El pago con tarjeta no ha sido confirmado' });
      }
    }

    if (metodoPagoSeleccionado === 'PayPal') {
      if (!process.env.PAYPAL_CLIENT_ID || !process.env.PAYPAL_CLIENT_SECRET || !String(paymentId || '').trim()) {
        return res.status(402).json({ message: 'El pago con PayPal no ha sido confirmado' });
      }
      const apiBase = (process.env.PAYPAL_API_BASE_URL || 'https://api-m.sandbox.paypal.com').replace(/\/$/, '');
      const basic = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64');
      const token = await proveedorRequest(`${apiBase}/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: 'grant_type=client_credentials'
      });
      const captured = await proveedorRequest(`${apiBase}/v2/checkout/orders/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Bearer ${token.access_token}` }
      });
      if (captured.status !== 'COMPLETED') {
        return res.status(402).json({ message: 'El pago con PayPal no ha sido confirmado' });
      }
      const customId = captured.purchase_units?.[0]?.custom_id;
      if (customId && String(customId) !== String(userId)) {
        return res.status(403).json({ message: 'La orden de PayPal no pertenece a esta cuenta' });
      }
    }

    if (metodoPagoSeleccionado !== 'Paynet') {
      const ordenExistente = await Order.findOne({ paymentProviderId: String(paymentId) }).select('_id').lean();
      if (ordenExistente) {
        await User.findByIdAndUpdate(userId, { $set: { carrito: [] } });
        return res.status(200).json({
          message: 'Compra ya registrada',
          orderId: ordenExistente._id,
          total: (await Order.findById(ordenExistente._id).select('total').lean()).total,
          metodoPago: metodoPagoSeleccionado
        });
      }
    }

    const camposEnvio = ['nombre', 'telefono', 'direccion', 'ciudad', 'estado', 'codigoPostal'];
    if (camposEnvio.some((campo) => !String(envio[campo] || '').trim())) {
      return res.status(400).json({ message: 'Completa todos los datos de envío' });
    }

    const user = await User.findById(userId).select('equipos');
    if (!user) return res.status(401).json({ message: 'La sesión no es válida' });

    if (items.some((item) => !item || typeof item !== 'object'
      || !mongoose.Types.ObjectId.isValid(item.productoId)
      || !mongoose.Types.ObjectId.isValid(item.equipoId))) {
      return res.status(400).json({ message: 'El carrito contiene un producto o equipo no válido' });
    }

    const ids = items.map((item) => item.productoId);
    const productos = await Producto.find({ _id: { $in: ids }, activo: true }).lean();
    const ordenItems = [];
    let total = 0;
    const cantidadesPorProducto = new Map();

    for (const item of items) {
      const cantidad = Number(item.cantidad);
      if (!Number.isInteger(cantidad) || cantidad < 1) {
        return res.status(400).json({ message: 'La cantidad de un producto no es válida' });
      }

      const producto = productos.find((elemento) => String(elemento._id) === String(item.productoId));
      const equipo = user.equipos.id(item.equipoId);
      if (!producto || !equipo) {
        return res.status(409).json({ message: 'Un producto o equipo del carrito ya no está disponible' });
      }
      if (!Number.isFinite(producto.precio) || Number(item.precio) !== Number(producto.precio)) {
        return res.status(409).json({
          message: `El precio de ${producto.nombre} cambió. Actualiza tu carrito antes de continuar`
        });
      }

      const compatibilidad = validarCompatibilidadProducto(producto, equipo);
      if (!compatibilidad.ok) {
        return res.status(409).json({ message: `${producto.nombre}: ${compatibilidad.message}` });
      }

      const cantidadAcumulada = (cantidadesPorProducto.get(String(producto._id)) || 0) + cantidad;
      cantidadesPorProducto.set(String(producto._id), cantidadAcumulada);
      if (!Number.isFinite(producto.stock) || producto.stock < cantidadAcumulada) {
        return res.status(409).json({ message: `No hay stock suficiente para ${producto.nombre}` });
      }

      const subtotal = producto.precio * cantidad;
      total += subtotal;
      ordenItems.push({
        productoId: producto._id,
        nombre: producto.nombre,
        equipoId: equipo._id,
        equipoNombre: equipo.nombre,
        cantidad,
        precioUnitario: producto.precio,
        subtotal,
        compatibilidad: compatibilidad.message
      });
    }

    for (const [productoId, cantidad] of cantidadesPorProducto) {
      const productoDisponible = await Producto.findOne({
        _id: productoId,
        activo: true,
        stock: { $gte: cantidad }
      }).select('_id').lean();
      if (!productoDisponible) {
        return res.status(409).json({
          message: 'El stock cambió mientras se confirmaba la compra. Actualiza tu carrito e inténtalo nuevamente'
        });
      }
    }

    const stocksDescontados = [];
    for (const [productoId, cantidad] of cantidadesPorProducto) {
      const actualizado = await Producto.updateOne(
        { _id: productoId, activo: true, stock: { $gte: cantidad } },
        { $inc: { stock: -cantidad } }
      );
      if (actualizado.modifiedCount !== 1) {
        for (const descontado of stocksDescontados.reverse()) {
          await Producto.updateOne(
            { _id: descontado.productoId, activo: true },
            { $inc: { stock: descontado.cantidad } }
          );
        }
        return res.status(409).json({ message: 'El stock cambió mientras se confirmaba la compra. Inténtalo nuevamente' });
      }
      stocksDescontados.push({productoId, cantidad});
    }

    const subtotalOrden = total;
    let descuento = { cuponId: null, cantidad: 0, descripcion: '' };
    if (couponId && mongoose.Types.ObjectId.isValid(couponId)) {
      const cupon = await Coupon.findOne({ _id: couponId, userId, status: { $in: ['available', 'reserved'] } });
      if (cupon && subtotalOrden > cupon.amount) {
        descuento = {
          cuponId: cupon._id,
          cantidad: cupon.amount,
          descripcion: cupon.description
        };
        total = Math.max(0, Math.round((subtotalOrden - cupon.amount) * 100) / 100);
        cupon.status = 'used';
        cupon.usedAt = new Date();
        cupon.reservationId = undefined;
        cupon.reservedUntil = undefined;
        await cupon.save();
      }
    }

    const order = await Order.create({
      userId,
      items: ordenItems,
      subtotal: subtotalOrden,
      descuento,
      total,
      metodoPago: metodoPagoSeleccionado,
      paymentProviderId: metodoPagoSeleccionado === 'Paynet' ? null : String(paymentId),
      pago: {
        estado: metodoPagoSeleccionado === 'Paynet' ? 'Pendiente' : 'Pagado',
        transaccionId: metodoPagoSeleccionado === 'Paynet' ? null : String(transactionId || paymentId)
      },
      estado: metodoPagoSeleccionado === 'Paynet' ? 'Pendiente de pago' : 'Pagada',
      envio: camposEnvio.reduce((datos, campo) => {
        datos[campo] = String(envio[campo]).trim();
        return datos;
      }, {})
    });

    await User.findByIdAndUpdate(userId, { $set: { carrito: [] } });

    res.status(201).json({
      message: 'Compra confirmada correctamente',
      orderId: order._id,
      total: order.total,
      metodoPago: order.metodoPago
    });
  } catch (error) {
    console.error('Error al crear la orden:', error.message);
    res.status(500).json({ message: 'No se pudo confirmar la compra' });
  }
});