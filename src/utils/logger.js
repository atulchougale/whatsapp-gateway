require("dotenv").config();

const fs = require("fs");
const path = require("path");

const LOG_DIRECTORY = path.join(__dirname, "../../logs");

const LOG_LEVEL =
    (process.env.LOG_LEVEL || "INFO").toUpperCase();

const LOG_RETENTION_DAYS =
    parseInt(process.env.LOG_RETENTION_DAYS || "30", 10);

const LEVELS = {
    INFO: 1,
    WARN: 2,
    ERROR: 3
};

/**
 * Create Logs Directory
 */
function ensureLogDirectory() {

    try {

        if (!fs.existsSync(LOG_DIRECTORY)) {

            fs.mkdirSync(LOG_DIRECTORY, {
                recursive: true
            });

        }

    }
    catch (error) {

        console.error("[LOGGER ERROR] Unable to create log directory.");

        console.error(error);

    }

}

/**
 * Delete Old Log Files
 */
function cleanupOldLogs() {

    try {

        ensureLogDirectory();

        const files = fs.readdirSync(LOG_DIRECTORY);

        const currentTime = Date.now();

        files.forEach(file => {

            if (!file.endsWith(".txt"))
                return;

            const filePath =
                path.join(LOG_DIRECTORY, file);

            const stats =
                fs.statSync(filePath);

            const ageInDays =
                (currentTime - stats.mtimeMs) /
                (1000 * 60 * 60 * 24);

            if (ageInDays > LOG_RETENTION_DAYS) {

                fs.unlink(filePath, err => {

                    if (err) {

                        console.error(
                            `[LOGGER ERROR] Failed to delete ${file}`
                        );

                        console.error(err);

                    }
                    else {

                        console.log(
                            `[LOGGER] Deleted old log file : ${file}`
                        );

                    }

                });

            }

        });

    }
    catch (error) {

        console.error("[LOGGER ERROR] Log cleanup failed.");

        console.error(error);

    }

}

/**
 * Current Timestamp
 */
function getTimestamp() {

    return new Date().toISOString();

}

/**
 * Today's Log File
 */
function getLogFilePath() {

    const today =
        new Date().toISOString().split("T")[0];

    return path.join(
        LOG_DIRECTORY,
        `${today}.txt`
    );

}

/**
 * Check Log Level
 */
function shouldLog(level) {

    return LEVELS[level] >= LEVELS[LOG_LEVEL];

}

/**
 * Write Log File
 */
function writeLog(level, message, error = null) {

    if (!shouldLog(level))
        return;

    ensureLogDirectory();

    let logMessage =
        `[${getTimestamp()}] [${level}] ${message}`;

    if (error) {

        if (error.stack) {

            logMessage += `\n${error.stack}`;

        }
        else {

            logMessage += `\n${error}`;

        }

    }

    logMessage += "\n";

    fs.appendFile(

        getLogFilePath(),

        logMessage,

        "utf8",

        err => {

            if (err) {

                console.error(
                    "[LOGGER ERROR] Failed to write log."
                );

                console.error(err);

            }

        }

    );

}

/**
 * INFO
 */
function info(message) {

    if (!shouldLog("INFO"))
        return;

    console.log(
        `[${getTimestamp()}] [INFO] ${message}`
    );

    writeLog(
        "INFO",
        message
    );

}

/**
 * WARN
 */
function warn(message) {

    if (!shouldLog("WARN"))
        return;

    console.warn(
        `[${getTimestamp()}] [WARN] ${message}`
    );

    writeLog(
        "WARN",
        message
    );

}

/**
 * ERROR
 */
function error(message, err = null) {

    if (!shouldLog("ERROR"))
        return;

    console.error(
        `[${getTimestamp()}] [ERROR] ${message}`
    );

    if (err) {

        console.error(err);

    }

    writeLog(
        "ERROR",
        message,
        err
    );

}

/**
 * Initialize Logger
 */
function initializeLogger() {

    ensureLogDirectory();

    cleanupOldLogs();

    info("Logger Initialized.");

}

module.exports = {

    initializeLogger,
    info,
    warn,
    error

};