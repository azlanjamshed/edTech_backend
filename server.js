const app = require("./src/app");
const { env } = require("./src/config/env");
const { connectDB, pool } = require("./src/config/db");

const startServer = async () => {
  try {
    await connectDB();
    const server = app.listen(env.PORT, () => {
      console.log(
        `Server running on http://localhost:${env.PORT} (${env.NODE_ENV})`,
      );
      console.log(
        `Payment gateway: Razorpay | Storage mode: ${env.STORAGE_MODE}`,
      );
    });

    server.on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        console.error(
          `Port ${env.PORT} is already in use. Update PORT in backend/.env (on macOS, AirPlay Receiver uses port 5000).`,
        );
      } else {
        console.error("Server error:", err.message);
      }
      process.exit(1);
    });

    const shutdown = async (signal) => {
      console.log(`\nReceived ${signal}. Shutting down gracefully...`);
      server.close(async () => {
        await pool.end();
        process.exit(0);
      });
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (err) {
    console.error("Failed to start server:", err.message);
    process.exit(1);
  }
};

startServer();
