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
      const requestedEffect = req.body && req.body.effect;
      const effectRaw = typeof requestedEffect === 'string' ? requestedEffect.trim().toLowerCase() : requestedEffect;
      const effect = effectRaw === undefined || effectRaw === '' ? 'kirk' : effectRaw;
      if (effect !== 'kirk' && effect !== 'beast' && effect !== 'tamames' && effect !== 'speed' && effect !== 'willyrex' && effect !== 'netanyahu' && effect !== 'vegeta777' && effect !== 'vinicius' && effect !== 'yamal' && effect !== 'rosalia' && effect !== 'elonmusk' && effect !== 'rubius' && effect !== 'listo') {
        throw new AppError(400, 'INVALID_EFFECT', config.messages.invalidEffect);
      }
      let prefix = 'kirkified';
      if (effect === 'beast') prefix = 'mrbeastified';
      if (effect === 'tamames') prefix = 'tamamesified';
      if (effect === 'speed') prefix = 'speedified';
      if (effect === 'willyrex') prefix = 'willyrexified';
      if (effect === 'netanyahu') prefix = 'netanyahuified';
      if (effect === 'vegeta777') prefix = 'vegeta777ified';
      if (effect === 'vinicius') prefix = 'viniciusified';
      if (effect === 'yamal') prefix = 'yamalified';
      if (effect === 'rosalia') prefix = 'rosaliaified';
      if (effect === 'elonmusk') prefix = 'elonmuskified';
      if (effect === 'rubius') prefix = 'rubiusified';
      if (effect === 'listo') prefix = 'listoified';
      const outputFilename = `${prefix}_${requestId}.jpg`;
      outputPath = path.join(config.outputDir, outputFilename);

      await fsp.mkdir(config.outputDir, { recursive: true });
      logger.info('upload accepted', {
        requestId,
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
      // The worker may still hold this file open after a timeout; unlinking it
      // is safe on Linux (the open descriptor keeps the inode alive) and makes
      // the worker fail cleanly if it has not opened it yet.
      if (inputPath) await fsp.unlink(inputPath).catch(() => {});

      if (failure && outputPath) {
        if (failure.code === 'ENGINE_TIMEOUT') {
          // A late response may still write the output. Give it a short grace
          // period, then remove it without blocking the request.
          const timer = setTimeout(() => {
            fsp.unlink(outputPath).catch(() => {});
          }, config.timeoutOutputGraceMs ?? 60_000);
          if (typeof timer.unref === 'function') timer.unref();
        } else {
          await fsp.unlink(outputPath).catch(() => {});
        }
      }
    }

    if (failure) next(failure);
  });

  return router;
}

module.exports = { createUploadRouter };
