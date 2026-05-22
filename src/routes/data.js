const express = require("express");
const rateLimiter = require("../middleware/rateLimiter");

const router = express.Router();

// Both routes in this file are tagged as endpoint type "read".

router.get("/list", rateLimiter("read"), (req, res) => {
  res.status(200).json({ ok: true });
});

router.get("/export", rateLimiter("read"), (req, res) => {
  res.status(200).json({ ok: true });
});

module.exports = router;
