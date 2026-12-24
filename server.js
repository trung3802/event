require('dotenv').config();
const http = require('http');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');

const { attachUser } = require('./src/middleware/auth.middleware');
const {
  setIO,
  registerStageSocket,
  unregisterStageSocket,
  getAllRemoteStates,
  updateRemoteState,
  getDashboardSnapshot
} = require('./src/services/realtime.service');
const viewRoutes = require('./src/routes/view.routes');
const apiRoutes = require('./src/routes/api.routes');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false }
});

setIO(io);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('view cache', false);

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));
app.use(attachUser);

app.use('/api', apiRoutes);
app.use('/', viewRoutes);

io.on('connection', (socket) => {
  socket.on('dashboard:subscribe', async () => {
    try {
      const snapshot = await getDashboardSnapshot();
      socket.emit('realtime:update', { eventType: 'INIT', meta: {}, snapshot });
      socket.emit('remote:state', getAllRemoteStates());
    } catch (err) {
      socket.emit('realtime:error', { message: err.message });
    }
  });

  // Moi man hinh LED (/draw?screen=LED_1..3) vao room rieng de 3 tram chay doc lap
  socket.on('stage:register', (payload = {}) => {
    for (const room of socket.rooms) {
      if (room.startsWith('stage-screen:')) socket.leave(room);
    }
    const normalized = registerStageSocket(socket.id, payload?.screenId || 'LED_1');
    socket.join(`stage-screen:${normalized}`);
    socket.emit('remote:state', getAllRemoteStates());
  });

  // Man hinh LED bao cao trang thai theo dung screenId cua minh
  socket.on('stage:status', (patch) => {
    if (!patch || typeof patch !== 'object') return;
    const allowed = {};
    if (patch.activeSessionId !== undefined) allowed.activeSessionId = patch.activeSessionId;
    if (patch.viewMode && ['overview', 'wheel'].includes(patch.viewMode)) allowed.viewMode = patch.viewMode;
    if (patch.stageStatus && ['IDLE', 'SPINNING', 'REVEALING_CHESTS', 'OVERLAY_OPEN'].includes(patch.stageStatus)) {
      allowed.stageStatus = patch.stageStatus;
    }
    updateRemoteState(patch.screenId || 'LED_1', allowed);
  });

  socket.on('disconnect', () => {
    unregisterStageSocket(socket.id);
  });
});

const PORT = Number(process.env.PORT || 4400);
server.listen(PORT, () => {
  console.log(`Lucky Draw Server running at http://localhost:${PORT}`);
});
