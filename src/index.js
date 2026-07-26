require("dotenv").config();

const express = require("express");

const logger = require("./utils/logger");

const {
    connectWhatsApp,
    closeWhatsAppConnection
} = require("./config/baileys");

const sendRoute = require("./routes/sendRoute");
const healthRoute = require("./routes/healthRoute");

const app = express();

const PORT = process.env.PORT || 3000;

app.use(express.json());

app.use("/api", sendRoute);
app.use("/api", healthRoute);

/*
|--------------------------------------------------------------------------
| Initialize Logger
|--------------------------------------------------------------------------
*/

logger.initializeLogger();

/*
|--------------------------------------------------------------------------
| Initialize WhatsApp
|--------------------------------------------------------------------------
*/

connectWhatsApp();

/*
|--------------------------------------------------------------------------
| Default Route
|--------------------------------------------------------------------------
*/

app.get("/", (req, res) => {

    res.status(200).json({

        success: true,
        application: "WhatsApp Gateway",
        status: "Running"

    });

});

/*
|--------------------------------------------------------------------------
| Start Express Server
|--------------------------------------------------------------------------
*/

const server = app.listen(PORT, () => {

    logger.info("======================================");
    logger.info("WhatsApp Gateway Started");
    logger.info(`Server Running : http://localhost:${PORT}`);
    logger.info("======================================");

});

/*
|--------------------------------------------------------------------------
| Graceful Shutdown
|--------------------------------------------------------------------------
*/

async function shutdown(signal) {

    logger.warn("======================================");
    logger.warn(`${signal} received.`);
    logger.warn("Shutting down application...");
    logger.warn("======================================");

    try {

        server.close(async () => {

            logger.info("Express Server Closed.");

            await closeWhatsAppConnection();

            logger.info("Application Stopped Successfully.");

            process.exit(0);

        });

    }
    catch (error) {

        logger.error(
            "Error occurred during application shutdown.",
            error
        );

        process.exit(1);

    }

}

/*
|--------------------------------------------------------------------------
| Process Events
|--------------------------------------------------------------------------
*/

process.on("SIGINT", () => {

    shutdown("SIGINT");

});

process.on("SIGTERM", () => {

    shutdown("SIGTERM");

});