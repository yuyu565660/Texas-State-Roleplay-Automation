"use strict";

const { EmbedBuilder } = require("discord.js");
const db = require("../database/database");
const config = require("../config.json");

const LOG_CHANNEL_ID = "1528423871122772068";
const MIN_ACCOUNT_AGE_DAYS = 80;
const POLL_INTERVAL_MS = 30000;
const processedJoinLogs = new Set();

function getServerKey() {
    return String(
        process.env.ERLC_SERVER_KEY ||
        config.erlc?.serverKey ||
        config.serverKey ||
        ""
    ).trim();
}

function rememberJoin(key) {
    processedJoinLogs.add(key);
    if (processedJoinLogs.size > 5000) {
        const keep = [...processedJoinLogs].slice(-2500);
        processedJoinLogs.clear();
        for (const item of keep) processedJoinLogs.add(item);
    }
}

async function getRobloxUser(id) {
    if (!/^\d+$/.test(String(id || ""))) return null;
    try {
        const response = await fetch(
            `https://users.roblox.com/v1/users/${id}`,
            { signal: AbortSignal.timeout(10000) }
        );
        if (!response.ok) return null;
        return await response.json();
    } catch (error) {
        console.error("[ALT DETECTOR] Roblox user lookup failed:", error.message || error);
        return null;
    }
}

module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        const serverKey = getServerKey();
        if (!serverKey) {
            console.warn("[ALT DETECTOR] Disabled: ERLC_SERVER_KEY is not configured.");
            return;
        }
        if (client._robloxAltDetectorStarted) return;
        client._robloxAltDetectorStarted = true;

        let polling = false;
        let missingLogChannelWarned = false;
        console.log("Roblox Alt Detector Online");

        const checkRecentJoins = async () => {
            if (polling) return;
            polling = true;
            try {
                const response = await fetch(
                    "https://api.erlc.gg/v2/server",
                    {
                        headers: { "server-key": serverKey },
                        signal: AbortSignal.timeout(12000)
                    }
                );
                if (!response.ok) throw new Error("ER:LC API returned HTTP " + response.status);

                const server = await response.json();
                const joins = Array.isArray(server?.JoinLogs) ? server.JoinLogs : [];

                for (const join of joins) {
                    if (!join?.Join || !join.Player) continue;
                    const [username = "Unknown", robloxId = ""] = String(join.Player).split(":");
                    if (!/^\d+$/.test(robloxId)) continue;

                    const key = String(join.Player) + ":" + String(join.Timestamp || "") + ":join";
                    if (processedJoinLogs.has(key)) continue;

                    const approved = db.prepare(
                        "SELECT roblox_id FROM approved_alts WHERE roblox_id = ?"
                    ).get(robloxId);
                    if (approved) {
                        rememberJoin(key);
                        continue;
                    }

                    const user = await getRobloxUser(robloxId);
                    if (!user) continue;
                    const createdAt = new Date(user.created).getTime();
                    if (!Number.isFinite(createdAt)) continue;

                    const age = Math.floor((Date.now() - createdAt) / 86400000);
                    if (age >= MIN_ACCOUNT_AGE_DAYS) {
                        rememberJoin(key);
                        continue;
                    }

                    const channel = client.channels.cache.get(LOG_CHANNEL_ID) ||
                        await client.channels.fetch(LOG_CHANNEL_ID).catch(() => null);
                    if (!channel?.isTextBased?.()) {
                        if (!missingLogChannelWarned) {
                            console.error("[ALT DETECTOR] Cannot access log channel " + LOG_CHANNEL_ID + ".");
                            missingLogChannelWarned = true;
                        }
                        continue;
                    }

                    const embed = new EmbedBuilder()
                        .setTitle("Roblox Alt Detected")
                        .setColor("#3498DB")
                        .setDescription(
                            "Roblox Username:\n**" + username + "**\n\n" +
                            "Roblox ID:\n`" + robloxId + "`\n\n" +
                            "Account Age:\n**" + age + " days**\n\n" +
                            "Detection:\nAccount younger than " + MIN_ACCOUNT_AGE_DAYS + " days"
                        )
                        .setTimestamp();

                    try {
                        await channel.send({ embeds: [embed] });
                        rememberJoin(key);
                        missingLogChannelWarned = false;
                    } catch (error) {
                        console.error("[ALT DETECTOR] Could not send detection log:", error.message || error);
                    }
                }
            } catch (error) {
                console.error("[ALT DETECTOR] Poll failed:", error.message || error);
            } finally {
                polling = false;
            }
        };

        await checkRecentJoins();
        client._robloxAltDetectorInterval = setInterval(checkRecentJoins, POLL_INTERVAL_MS);
        if (client._robloxAltDetectorInterval.unref) client._robloxAltDetectorInterval.unref();
    }
};
