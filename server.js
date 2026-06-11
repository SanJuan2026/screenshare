const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const path = require('path');
const NodeMediaServer = require('node-media-server');
const { execSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');

// ─── Config ──────────────────────────────────────────────────
const PORT       = process.env.PORT       || 3000;
const RTMP_PORT  = process.env.RTMP_PORT  || 1935;
const ACCESS_KEY = process.env.ACCESS_KEY || 'lacteossanjuan2024';
const STREAM_KEY = process.env.STREAM_KEY || 'stream';
const HLS_DIR    = path.join(os.tmpdir(), 'hls');

// Crear directorio HLS
if (!fs.existsSync(HLS_DIR)) fs.mkdirSync(HLS_DIR, { recursive: true });

// ─── Express + WebSocket ──────────────────────────────────────
const app    = express();
const server = http.createServer(app);
const wss    = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));

// Servir archivos HLS con headers correctos
app.use('/hls', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-cache');
  if (req.path.endsWith('.m3u8')) res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  if (req.path.endsWith('.ts'))   res.setHeader('Content-Type', 'video/mp2t');
  next();
}, express.static(HLS_DIR));

// Estado del stream HLS
app.get('/hls-status', (req, res) => {
  const m3u8 = path.join(HLS_DIR, `${STREAM_KEY}.m3u8`);
  res.json({ live: fs.existsSync(m3u8) });
});

app.get('/',          (req, res) => res.redirect('/broadcast'));
app.get('/broadcast', (req, res) => res.sendFile(path.join(__dirname, 'public', 'broadcast.html')));
app.get('/view',      (req, res) => res.sendFile(path.join(__dirname, 'public', 'view.html')));

// ─── Node Media Server (RTMP) ────────────────────────────────
const nmsConfig = {
  rtmp: {
    port: RTMP_PORT,
    chunk_size: 60000,
    gop_cache: true,
    ping: 30,
    ping_timeout: 60
  },
  logType: 0
};

const nms = new NodeMediaServer(nmsConfig);

let ffmpegProcess = null;

nms.on('prePublish', (id, StreamPath, args) => {
  console.log(`[RTMP] Stream entrante: ${StreamPath}`);
  const key = StreamPath.split('/').pop();
  if (key !== STREAM_KEY) {
    console.log(`[RTMP] Clave incorrecta: ${key}`);
    const session = nms.getSession(id);
    if (session) session.reject();
    return;
  }
  startHLS();
});

nms.on('donePublish', (id, StreamPath) => {
  console.log(`[RTMP] Stream terminado: ${StreamPath}`);
  stopHLS();
});

function startHLS() {
  stopHLS();
  console.log('[HLS] Iniciando conversión FFmpeg...');

  // Verificar si FFmpeg está disponible
  try {
    execSync('ffmpeg -version', { stdio: 'ignore' });
  } catch {
    console.error('[HLS] FFmpeg no encontrado — solo RTMP disponible');
    return;
  }

  const rtmpUrl = `rtmp://127.0.0.1:${RTMP_PORT}/live/${STREAM_KEY}`;
  const m3u8Out = path.join(HLS_DIR, `${STREAM_KEY}.m3u8`);

  ffmpegProcess = spawn('ffmpeg', [
    '-i', rtmpUrl,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-tune', 'zerolatency',
    '-c:a', 'aac',
    '-ar', '44100',
    '-f', 'hls',
    '-hls_time', '2',
    '-hls_list_size', '6',
    '-hls_flags', 'delete_segments+append_list',
    '-hls_segment_filename', path.join(HLS_DIR, `${STREAM_KEY}_%03d.ts`),
    m3u8Out
  ]);

  ffmpegProcess.stderr.on('data', (d) => {
    const line = d.toString();
    if (line.includes('fps') || line.includes('speed')) process.stdout.write('.');
  });

  ffmpegProcess.on('close', (code) => {
    console.log(`\n[HLS] FFmpeg cerrado (code ${code})`);
    ffmpegProcess = null;
  });
}

function stopHLS() {
  if (ffmpegProcess) {
    ffmpegProcess.kill('SIGTERM');
    ffmpegProcess = null;
  }
  // Limpiar archivos HLS
  try {
    fs.readdirSync(HLS_DIR)
      .filter(f => f.startsWith(STREAM_KEY))
      .forEach(f => fs.unlinkSync(path.join(HLS_DIR, f)));
  } catch {}
}

// ─── WebSocket signaling (WebRTC — mantener compatibilidad) ──
const rooms = {};

wss.on('connection', (ws) => {
  ws.id = Math.random().toString(36).slice(2);
  ws.role = null;
  ws.roomId = null;

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    switch (msg.type) {
      case 'broadcaster-join': {
        if (msg.key !== ACCESS_KEY) {
          ws.send(JSON.stringify({ type: 'error', message: 'Clave de acceso incorrecta' }));
          return;
        }
        const roomId = msg.roomId || 'default';
        ws.role = 'broadcaster'; ws.roomId = roomId;
        if (!rooms[roomId]) rooms[roomId] = { broadcaster: null, viewers: new Map() };
        rooms[roomId].broadcaster = ws;
        ws.send(JSON.stringify({ type: 'broadcaster-ready', roomId }));
        rooms[roomId].viewers.forEach(v => v.send(JSON.stringify({ type: 'broadcaster-available' })));
        break;
      }
      case 'viewer-join': {
        const roomId = msg.roomId || 'default';
        ws.role = 'viewer'; ws.roomId = roomId;
        if (!rooms[roomId]) rooms[roomId] = { broadcaster: null, viewers: new Map() };
        rooms[roomId].viewers.set(ws.id, ws);
        const hasBroadcaster = !!(rooms[roomId].broadcaster?.readyState === 1);
        ws.send(JSON.stringify({ type: 'viewer-ready', viewerId: ws.id, hasBroadcaster }));
        if (hasBroadcaster) rooms[roomId].broadcaster.send(JSON.stringify({ type: 'new-viewer', viewerId: ws.id }));
        break;
      }
      case 'offer': {
        const room = rooms[ws.roomId]; if (!room) return;
        const viewer = room.viewers.get(msg.viewerId);
        if (viewer) viewer.send(JSON.stringify({ type: 'offer', offer: msg.offer }));
        break;
      }
      case 'answer': {
        const room = rooms[ws.roomId]; if (!room || !room.broadcaster) return;
        room.broadcaster.send(JSON.stringify({ type: 'answer', answer: msg.answer, viewerId: ws.id }));
        break;
      }
      case 'ice-candidate': {
        const room = rooms[ws.roomId]; if (!room) return;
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
    const room = rooms[ws.roomId]; if (!room) return;
    if (ws.role === 'broadcaster') {
      room.broadcaster = null;
      room.viewers.forEach(v => v.send(JSON.stringify({ type: 'broadcaster-disconnected' })));
    } else if (ws.role === 'viewer') {
      room.viewers.delete(ws.id);
      if (room.broadcaster) room.broadcaster.send(JSON.stringify({ type: 'viewer-left', viewerId: ws.id }));
    }
  });
});

// ─── Arrancar todo ───────────────────────────────────────────
nms.run();

server.listen(PORT, () => {
  console.log(`\n✅ Servidor HTTP:  http://localhost:${PORT}`);
  console.log(`📡 Servidor RTMP:  rtmp://TU_DOMINIO:${RTMP_PORT}/live/${STREAM_KEY}`);
  console.log(`🎬 URL HLS:        https://TU_DOMINIO/hls/${STREAM_KEY}.m3u8`);
  console.log(`🔑 Stream Key:     ${STREAM_KEY}`);
  console.log(`🔒 Access Key:     ${ACCESS_KEY}\n`);
});
