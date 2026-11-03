'use strict';

const express = require('express');

function createHealthRouter({ engine, state, version }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const ready = Boolean(engine.ready);

    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'starting',
      version,
      pendingRequests: engine.pendingCount,
      activeUploads: state.activeUploads,
      uptimeSeconds: Math.round(process.uptime()),
      workerReady: ready,
    });
  });

  return router;
}

module.exports = { createHealthRouter };
