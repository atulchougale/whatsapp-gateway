require("dotenv").config();

const fs = require("fs");
const path = require("path");

const LOG_DIRECTORY =
    path.join(__dirname, "../../logs");

const LEVELS = {

    INFO: 1,
    WARN: 2,
    ERROR: 3

};

const LOG_LEVEL = LEVELS[
    (process.env.LOG_LEVEL || "INFO").toUpperCase()
]

    ? (process.env.LOG_LEVEL || "INFO").toUpperCase()

    : "INFO";

const LOG_RETENTION_DAYS =
    parseInt(
        process.env.LOG_RETENTION_DAYS || "30",
        10
    );

/*
|--------------------------------------------------------------------------
| Create Logs Directory
|--------------------------------------------------------------------------
*/

function ensureLogDirectory() {

    try {

        if (!fs.existsSync(LOG_DIRECTORY)) {

            fs.mkdirSync(

                LOG_DIRECTORY,

                {

                    recursive: true

                }

            );

        }

    }
    catch (error) {

        console.error(
            "[LOGGER ERROR] Unable to create log directory."
        );

        console.error(error);

    }

}

/*
|--------------------------------------------------------------------------
| Cleanup Old Logs
|--------------------------------------------------------------------------
*/

function cleanupOldLogs() {

    try {

        ensureLogDirectory();

        const files =
            fs.readdirSync(LOG_DIRECTORY);

        const currentTime =
            Date.now();

        files.forEach(file => {

            if (!file.endsWith(".txt")) {

                return;

            }

            const filePath =
                path.join(LOG_DIRECTORY, file);

            const stats =
                fs.statSync(filePath);

            const ageInDays =

                (currentTime - stats.mtimeMs)

                / (1000 * 60 * 60 * 24);

            if (ageInDays <= LOG_RETENTION_DAYS) {

                return;

            }

            fs.unlink(

                filePath,

                err => {

                    if (err) {

                        console.error(
                            `[LOGGER ERROR] Failed to delete ${file}`
                        );

                        console.error(err);

                        return;

                    }

                    console.log(
                        `[LOGGER] Deleted old log file : ${file}`
                    );

                }

            );

        });

    }
    catch (error) {

        console.error(
            "[LOGGER ERROR] Log cleanup failed."
        );

        console.error(error);

    }

}

/*
|--------------------------------------------------------------------------
| Timestamp
|--------------------------------------------------------------------------
*/

function getTimestamp() {

    return new Date().toISOString();

}

/*
|--------------------------------------------------------------------------
| Today's Log File
|--------------------------------------------------------------------------
*/

function getLogFilePath() {

    const today =
        new Date()
            .toISOString()
            .split("T")[0];

    return path.join(

        LOG_DIRECTORY,

        `${today}.txt`

    );

}

/*
|--------------------------------------------------------------------------
| Log Level Check
|--------------------------------------------------------------------------
*/

function shouldLog(level) {

    return LEVELS[level] >= LEVELS[LOG_LEVEL];

}

/*
|--------------------------------------------------------------------------
| Write Log
|--------------------------------------------------------------------------
*/

function writeLog(

    level,

    message,

    err = null

) {

    if (!shouldLog(level)) {

        return;

    }

    ensureLogDirectory();

    let logMessage =

        `[${getTimestamp()}] [${level}] ${message}`;

    if (err) {

        logMessage += "\n";

        if (err.stack) {

            logMessage += err.stack;

        }
        else {

            logMessage += err.toString();

        }

    }

    logMessage += "\n";

    fs.appendFile(

        getLogFilePath(),

        logMessage,

        {

            encoding: "utf8"

        },

        error => {

            if (error) {

                console.error(
                    "[LOGGER ERROR] Failed to write log."
                );

                console.error(error);

            }

        }

    );

}

/*
|--------------------------------------------------------------------------
| INFO
|--------------------------------------------------------------------------
*/

function info(message) {

    const text =
        `[${getTimestamp()}] [INFO] ${message}`;

    console.log(text);

    writeLog(

        "INFO",

        message

    );

}

/*
|--------------------------------------------------------------------------
| WARN
|--------------------------------------------------------------------------
*/

function warn(message) {

    const text =
        `[${getTimestamp()}] [WARN] ${message}`;

    console.warn(text);

    writeLog(

        "WARN",

        message

    );

}

/*
|--------------------------------------------------------------------------
| ERROR
|--------------------------------------------------------------------------
*/

function error(

    message,

    err = null

) {

    const text =
        `[${getTimestamp()}] [ERROR] ${message}`;

    console.error(text);

    if (err) {

        console.error(err);

    }

    writeLog(

        "ERROR",

        message,

        err

    );

}

/*
|--------------------------------------------------------------------------
| Initialize Logger
|--------------------------------------------------------------------------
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