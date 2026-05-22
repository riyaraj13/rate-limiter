const express = require("express");
const rateLimiter = require("../middleware/rateLimiter");

const router = express.Router();

// Both routes in this file are tagged as endpoint type "ai".
// The tag is passed directly to the middleware factory — the URL path is
// never inspected to determine the endpoint type.

router.post("/generate", rateLimiter("ai"), (req, res) => {
  res.status(200).json({ ok: true });
});

router.post("/summarise", rateLimiter("ai"), (req, res) => {
  res.status(200).json({ ok: true });
});

module.exports = router;
