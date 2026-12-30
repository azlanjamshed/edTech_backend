const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const { env } = require("./config/env");
const { LOCAL_PUBLIC_DIR } = require("./config/storage");
const { apiLimiter } = require("./middleware/rateLimit.middleware");
const {
  notFoundHandler,
  errorHandler,
} = require("./middleware/error.middleware");
const authRoutes = require("./modules/auth/auth.route");
const pdfRoutes = require("./modules/pdf/pdf.route");
const orderRoutes = require("./modules/order/order.route");
const {
  myCoursesRouter,
  downloadRouter,
} = require("./modules/download/download.route");
const adminRoutes = require("./modules/admin/admin.route");
const referralRoutes = require("./modules/referral/referral.route");
const seoRoutes = require("./modules/seo/seo.route");

const app = express();

// Trust proxy for accurate IP logging behind Render/Railway/Nginx
app.set("trust proxy", 1);

// Security headers (allow cross-origin resource loading for thumbnails & PDF previews)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

// CORS configuration supporting configured CLIENT_URL and Vite dev localhost ports
const allowedOrigins = new Set([
  env.CLIENT_URL,
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(cookieParser());

// Serve ONLY public assets (cover thumbnails & watermarked preview PDFs) when using LOCAL storage.
// Private full PDFs are NEVER exposed via express.static!
if (env.STORAGE_MODE === "LOCAL") {
  app.use(
    "/assets",
    express.static(LOCAL_PUBLIC_DIR, { maxAge: "1d", fallthrough: true }),
  );
}

// Public SEO endpoints (dynamic XML sitemap & robots.txt)
app.use("/", seoRoutes);
app.use("/api/v1/seo", seoRoutes);

// Health check
app.get("/api/v1/health", (_req, res) => {
  res.json({
    success: true,
    data: {
      status: "ok",
      paymentGateway: "RAZORPAY",
      storageMode: env.STORAGE_MODE,
      timestamp: new Date().toISOString(),
    },
    message: "API is healthy",
  });
});

// Global API rate limiter
app.use("/api/v1", apiLimiter);

// Feature routes
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/pdfs", pdfRoutes);
app.use("/api/v1/orders", orderRoutes);
app.use("/api/v1/my-courses", myCoursesRouter);
app.use("/api/v1/downloads", downloadRouter);
app.use("/api/v1/referrals", referralRoutes);
app.use("/api/v1/admin", adminRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
