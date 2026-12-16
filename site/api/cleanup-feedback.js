// Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT
// Runs once a day (see the "crons" entry in vercel.json) and deletes feedback older than 90 days,
// as the privacy policy promises. It only ever deletes files under feedback/ that are past that age,
// so calling it by hand does nothing that wasn't due anyway.
const { list, del } = require('@vercel/blob');

const KEEP_DAYS = 90;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) { res.statusCode = 401; return res.end('unauthorized'); }
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  let cursor; let deleted = 0; let kept = 0;
  try {
    do {
      const page = await list({ prefix: 'feedback/', cursor, limit: 1000 });
      const old = page.blobs.filter((b) => new Date(b.uploadedAt).getTime() < cutoff).map((b) => b.url);
      kept += page.blobs.length - old.length;
      if (old.length) { await del(old); deleted += old.length; }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  } catch (e) {
    console.error('feedback cleanup failed', e && e.message);
    res.statusCode = 500; return res.end('cleanup failed');
  }
  res.setHeader('Content-Type', 'application/json');
  return res.end(JSON.stringify({ ok: true, deleted, kept }));
};
