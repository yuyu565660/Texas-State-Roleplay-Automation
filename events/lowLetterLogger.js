const axios = require("axios");
const { EmbedBuilder } = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config();

const LOG_CHANNEL_ID = process.env.LOW_LETTER_LOG_CHANNEL_ID || "1526669935885942936";
const LOW_LETTER_STATE = path.join(__dirname, "..", "database", "lowLetterSeen.json");
const LEGACY_LOW_LETTER_LOG = path.join(__dirname, "..", "database", "lowLetterLogs.json");
const SERVER_NAME = "San Francisco Roleplay";
const LOG_SOURCE = "Command Logs";
let intervalStarted = false;
let checkInProgress = false;
let missingChannelWarned = false;
let seenCommandsLoaded = false;
let seenCommandsWritable = true;

function loadSeenCommands() {
    if (seenCommandsLoaded) return;

    if (!(global.lowLetterLoggedCommands instanceof Set)) {
        global.lowLetterLoggedCommands = new Set();
    }

    try {
        fs.mkdirSync(path.dirname(LOW_LETTER_STATE), { recursive: true });

        // Prefer the current deduplication file. The historical lowLetterLogs
        // archive is only a one-time fallback and is never modified here.
        const candidates = [LOW_LETTER_STATE, LEGACY_LOW_LETTER_LOG];
        for (const sourcePath of candidates) {
            if (!fs.existsSync(sourcePath)) continue;

            try {
                const raw = fs.readFileSync(sourcePath, "utf8");
                // Older builds appended the literal characters backslash+n
                // after JSON.stringify(...), making valid JSON fail to parse.
                const normalized = raw.trim().replace(/(?:\\n)+\s*$/, "").trim();
                if (!normalized) throw new Error("Low-letter state file is empty.");

                const records = JSON.parse(normalized);
                if (!Array.isArray(records) || records.some(value => typeof value !== "string")) {
                    throw new Error("Low-letter state must be a JSON array of command identifiers.");
                }

                for (const id of records) global.lowLetterLoggedCommands.add(id);
                seenCommandsLoaded = true;
                return;
            } catch (error) {
                console.warn(
                    "[LOW LETTER LOGGER] Could not read " + path.basename(sourcePath) +
                    "; trying the fallback state file:",
                    error.message || error
                );

                // Preserve a broken current state file for manual recovery.
                if (sourcePath === LOW_LETTER_STATE) {
                    try {
                        const backupPath = LOW_LETTER_STATE + ".corrupt-" + Date.now();
                        fs.copyFileSync(LOW_LETTER_STATE, backupPath);
                        console.warn("[LOW LETTER LOGGER] Preserved the unreadable state at " + path.basename(backupPath) + ".");
                    } catch (backupError) {
                        console.error("[LOW LETTER LOGGER] Could not back up unreadable state:", backupError.message || backupError);
                    }
                }
            }
        }
    } catch (error) {
        console.error("[LOW LETTER LOGGER] Could not initialize persistent deduplication data:", error);
    }

    // If both sources are missing or damaged, continue with a fresh in-memory
    // set and write a valid new state after the next successful log delivery.
    seenCommandsLoaded = true;
    seenCommandsWritable = true;
}

function saveSeenCommands() {
    if (!seenCommandsWritable) return false;
    const temporaryPath = LOW_LETTER_STATE + ".tmp-" + process.pid;

    try {
        fs.mkdirSync(path.dirname(LOW_LETTER_STATE), { recursive: true });
        // Write a real newline, not the literal backslash+n sequence.
        fs.writeFileSync(
            temporaryPath,
            JSON.stringify([...global.lowLetterLoggedCommands], null, 2) + "\n",
            "utf8"
        );
        fs.renameSync(temporaryPath, LOW_LETTER_STATE);
        return true;
    } catch (error) {
        try { if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath); } catch {}
        console.error("[LOW LETTER LOGGER] Could not persist deduplication data:", error);
        return false;
    }
}

function formatDiscordTimestamp(timestamp) {
    const number = Number(timestamp);
    return Number.isFinite(number) ? `<t:${Math.floor(number)}:F>` : "Unknown";
}

function getRobloxInformation(player) {
    const parts = String(player || "").trim().split(":");
    return { username: parts[0] || "Unknown", userId: parts[1] || null };
}

function createRobloxLink(username, userId) {
    return userId ? `[${username}:${userId}](https://www.roblox.com/users/${userId})` : username;
}

async function checkCommands(client) {
    if (checkInProgress) return;
    checkInProgress = true;

    try {
        const serverKey = process.env.ERLC_SERVER_KEY;
        if (!serverKey) return;

        const response = await axios.get("https://api.erlc.gg/v2/server?CommandLogs=true", {
            headers: { "server-key": serverKey },
            timeout: 15000
        });

        const commands = response.data?.CommandLogs;
        if (!Array.isArray(commands)) return;

        let channel;
        try {
            channel = await client.channels.fetch(LOG_CHANNEL_ID);
        } catch (error) {
            if (!missingChannelWarned) {
                console.error(`Low Letter Logger: channel ${LOG_CHANNEL_ID} is unavailable.`);
                missingChannelWarned = true;
            }
            return;
        }

        if (!channel?.isTextBased?.()) return;
        missingChannelWarned = false;

        loadSeenCommands();

        for (const log of commands) {
            if (!log) continue;

            const command = String(log.Command || "").trim();
            const parts = command.split(/\s+/);
            if (String(parts[0] || "").toLowerCase() !== ":to") continue;

            const username = parts[1];
            if (!username || username.length > 3) continue;

            const commandID = `${log.Player}-${log.Timestamp}-${log.Command}`;
            if (global.lowLetterLoggedCommands.has(commandID)) continue;

            const { username: robloxUsername, userId: robloxID } = getRobloxInformation(log.Player);
            const robloxUserText = createRobloxLink(robloxUsername, robloxID);
            const discordTimestamp = formatDiscordTimestamp(log.Timestamp);

            const embed = new EmbedBuilder()
                .setTitle("Low Letter Command Executed")
                .setColor("#3498DB")
                .setDescription(`${robloxUserText} used the command \`${command}\`\n\n**${SERVER_NAME} ${LOG_SOURCE} • ${discordTimestamp}**`)
                .setTimestamp();
await channel.send({ embeds: [embed] });
            // Mark only after Discord accepted the send; transient send failures
            // can then be retried on the next poll instead of being lost forever.
            global.lowLetterLoggedCommands.add(commandID);
            if (global.lowLetterLoggedCommands.size > 2000) {
                global.lowLetterLoggedCommands = new Set([...global.lowLetterLoggedCommands].slice(-1000));
            }
            saveSeenCommands();
        }

        if (global.lowLetterLoggedCommands.size > 2000) {
            global.lowLetterLoggedCommands = new Set([...global.lowLetterLoggedCommands].slice(-1000));
            saveSeenCommands();
        }
    } catch (error) {
        console.error("Low Letter Logger Error:", error.response?.data || error.message || error);
    } finally {
        checkInProgress = false;
    }
}

function startLowLetterLogger(client) {
    if (intervalStarted) return;
    if (!process.env.ERLC_SERVER_KEY) {
        console.warn("Low Letter Logger disabled: add ERLC_SERVER_KEY to the hosting variables.");
        return;
    }
    intervalStarted = true;
    console.log("Low Letter Logger Started");
    checkCommands(client);
    const timer = setInterval(() => checkCommands(client), 10000);
    timer.unref?.();
}

module.exports = startLowLetterLogger;
