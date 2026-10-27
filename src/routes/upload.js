'use strict';

const crypto = require('node:crypto');
const fsp = require('node:fs').promises;
const path = require('node:path');
const express = require('express');

const { AppError } = require('../errors');
const { detectImageType } = require('../lib/image-type');
const { safeOriginalName } = require('../lib/filename');

function createUploadRouter({ config, engine, logger, uploadSingle, rateLimit, gate }) {
  const router = express.Router();

  router.post('/', rateLimit, gate, uploadSingle, async (req, res, next) => {
    const inputPath = req.file && req.file.path;
    const originalName = safeOriginalName(req.file);
    let outputPath = null;
    let failure = null;

    try {
      if (!req.file) {
        throw new AppError(400, 'NO_FILE', config.messages.noFile);
      }

      const imageType = await detectImageType(inputPath);
      if (!imageType) {
        throw new AppError(415, 'UNSUPPORTED_IMAGE', config.messages.unsupported);
      }

      // The worker can die while the body is being written to disk.
      if (!engine.ready) {
        throw new AppError(503, 'ENGINE_NOT_READY', config.messages.warmingUp);
      }

      if (engine.pendingCount >= config.maxPendingRequests) {
        res.setHeader('Retry-After', '5');
        throw new AppError(503, 'ENGINE_BUSY', config.messages.busy);
      }

      const requestId = crypto.randomUUID();
      const effect = req.body && req.body.effect === 'beast' ? 'beast' : 'kirk';
      const prefix = effect === 'beast' ? 'mrbeastified' : 'kirkified';
      const outputFilename = `${prefix}_${requestId}.jpg`;
      outputPath = path.join(config.outputDir, outputFilename);

      await fsp.mkdir(config.outputDir, { recursive: true });
      logger.info('upload accepted', {
        requestId,
        name: originalName,
        bytes: req.file.size,
        imageType,
        effect,
      });

      await engine.request({ requestId, targetPath: inputPath, outputPath, effect });

      res.json({
        success: true,
        outputPath: `/uploads/output/${outputFilename}`,
        originalName,
      });
    } catch (error) {
      failure = error;
    } finally {
      // A timed-out worker may still be reading these paths, so retention owns
      // them. Any other failure means the request is dead: clean up now.
      const keepForWorker = failure && failure.code === 'ENGINE_TIMEOUT';
      if (inputPath && !keepForWorker) await fsp.unlink(inputPath).catch(() => {});
      if (failure && outputPath && !keepForWorker) await fsp.unlink(outputPath).catch(() => {});
    }

    if (failure) next(failure);
  });

  return router;
}

module.exports = { createUploadRouter };
