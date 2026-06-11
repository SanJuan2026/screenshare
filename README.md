# 📡 Screen Share — Lácteos San Juan

Sistema de transmisión de pantalla por WebRTC. Un PC transmite, múltiples pantallas reciben.

---

## Instalación

```bash
npm install
```

## Ejecutar el servidor

```bash
node server.js
```

Por defecto corre en **http://localhost:3000**

---

## Configuración

Puedes cambiar la clave de acceso y el puerto con variables de entorno:

```bash
ACCESS_KEY=miclavesecrena PORT=4000 node server.js
```

O crea un archivo `.env` y usa `dotenv` si prefieres.

---

## Cómo usarlo

### 1. PC que transmite (Broadcaster)
- Abre: `http://TU_IP:3000/broadcast`
- Ingresa la clave de acceso (`lacteossanjuan2024` por defecto)
- Presiona **"Iniciar transmisión"** y selecciona la pantalla/ventana
- Verás la URL para PosterBooking en la parte inferior

### 2. Pantallas receptoras (Viewers — PosterBooking)
- En PosterBooking, agrega contenido tipo **"Página web"** o **"URL"**
- Ingresa: `http://TU_IP:3000/view?room=default`
- La pantalla se conecta automáticamente y reconecta si se pierde la señal

---

## Acceso desde internet

Para acceder desde fuera de tu red local, necesitas:
- **Opción A**: Abrir el puerto 3000 en tu router (port forwarding a la IP del PC servidor)
- **Opción B**: Usar un túnel como [ngrok](https://ngrok.com): `ngrok http 3000`
- **Opción C**: Desplegar en un VPS/servidor (Railway, Render, etc.)

> ⚠️ Si las pantallas y el broadcaster están en la **misma red local**, no necesitas nada extra.

---

## Notas técnicas

- Usa **WebRTC** para transmisión de baja latencia
- El servidor Node.js actúa solo como **servidor de señalización** (WebSocket)
- El video viaja directamente entre el broadcaster y los viewers (P2P)
- Para redes complejas o detrás de NAT estricto, considera agregar un servidor **TURN** (coturn)
