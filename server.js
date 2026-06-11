const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// --- Config ---
const PORT = process.env.PORT || 3000;
const ACCESS_KEY = process.env.ACCESS_KEY || 'lacteossanjuan2024';

// Estado de transmisiones activas: roomId -> { broadcaster, viewers: Set }
const rooms = {};

app.use(express.static(path.join(__dirname, 'public')));

// Rutas principales
app.get('/', (req, res) => res.redirect('/broadcast'));
app.get('/broadcast', (req, res) => res.sendFile(path.join(__dirname, 'public', 'broadcast.html')));
app.get('/view', (req, res) => res.sendFile(path.join(__dirname, 'public', 'view.html')));

// WebSocket signaling
wss.on('connection', (ws) => {
  ws.id = Math.random().toString(36).slice(2);
  ws.role = null;
  ws.roomId = null;

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    switch (msg.type) {

      // Broadcaster inicia sala
      case 'broadcaster-join': {
        if (msg.key !== ACCESS_KEY) {
          ws.send(JSON.stringify({ type: 'error', message: 'Clave de acceso incorrecta' }));
          return;
        }
        const roomId = msg.roomId || 'default';
        ws.role = 'broadcaster';
        ws.roomId = roomId;

        if (!rooms[roomId]) rooms[roomId] = { broadcaster: null, viewers: new Map() };
        rooms[roomId].broadcaster = ws;

        ws.send(JSON.stringify({ type: 'broadcaster-ready', roomId }));
        console.log(`[${roomId}] Broadcaster conectado`);

        // Notificar a viewers en espera
        rooms[roomId].viewers.forEach((viewer) => {
          viewer.send(JSON.stringify({ type: 'broadcaster-available' }));
        });
        break;
      }

      // Viewer se une
      case 'viewer-join': {
        const roomId = msg.roomId || 'default';
        ws.role = 'viewer';
        ws.roomId = roomId;

        if (!rooms[roomId]) rooms[roomId] = { broadcaster: null, viewers: new Map() };
        rooms[roomId].viewers.set(ws.id, ws);

        const hasBroadcaster = !!(rooms[roomId].broadcaster?.readyState === 1);
        ws.send(JSON.stringify({ type: 'viewer-ready', viewerId: ws.id, hasBroadcaster }));
        console.log(`[${roomId}] Viewer ${ws.id} conectado`);

        // Notificar al broadcaster
        if (hasBroadcaster) {
          rooms[roomId].broadcaster.send(JSON.stringify({ type: 'new-viewer', viewerId: ws.id }));
        }
        break;
      }

      // Relay de señalización WebRTC (offer, answer, ICE)
      case 'offer': {
        const room = rooms[ws.roomId];
        if (!room) return;
        const viewer = room.viewers.get(msg.viewerId);
        if (viewer) viewer.send(JSON.stringify({ type: 'offer', offer: msg.offer, broadcasterId: ws.id }));
        break;
      }

      case 'answer': {
        const room = rooms[ws.roomId];
        if (!room || !room.broadcaster) return;
        room.broadcaster.send(JSON.stringify({ type: 'answer', answer: msg.answer, viewerId: ws.id }));
        break;
      }

      case 'ice-candidate': {
        const room = rooms[ws.roomId];
        if (!room) return;
        if (ws.role === 'broadcaster') {
          const viewer = room.viewers.get(msg.viewerId);
          if (viewer) viewer.send(JSON.stringify({ type: 'ice-candidate', candidate: msg.candidate, from: 'broadcaster' }));
        } else {
          if (room.broadcaster) room.broadcaster.send(JSON.stringify({ type: 'ice-candidate', candidate: msg.candidate, viewerId: ws.id, from: 'viewer' }));
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    const room = rooms[ws.roomId];
    if (!room) return;

    if (ws.role === 'broadcaster') {
      room.broadcaster = null;
      console.log(`[${ws.roomId}] Broadcaster desconectado`);
      room.viewers.forEach((viewer) => {
        viewer.send(JSON.stringify({ type: 'broadcaster-disconnected' }));
      });
    } else if (ws.role === 'viewer') {
      room.viewers.delete(ws.id);
      console.log(`[${ws.roomId}] Viewer ${ws.id} desconectado`);
      if (room.broadcaster) {
        room.broadcaster.send(JSON.stringify({ type: 'viewer-left', viewerId: ws.id }));
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`\n✅ Servidor corriendo en http://localhost:${PORT}`);
  console.log(`   Clave de acceso: ${ACCESS_KEY}`);
  console.log(`   Broadcaster: http://localhost:${PORT}/broadcast`);
  console.log(`   Viewer URL:  http://localhost:${PORT}/view\n`);
});
