const express = require("express");
const aiRoutes = require("./routes/ai");
const dataRoutes = require("./routes/data");

const app = express();

app.use(express.json());

// Mount route groups under their URL prefixes.
// Each sub-router attaches the correct endpoint-type tag independently
// of the path prefix used here.
app.use("/ai", aiRoutes);
app.use("/data", dataRoutes);

// Health check — not rate-limited.
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Rate limiter server running on port ${PORT}`);
});

module.exports = app; // exported for testing
