const {
    SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
    ButtonStyle, ChannelType, PermissionFlagsBits
} = require("discord.js");
const fs = require("fs");
const path = require("path");

const dbPath = path.join(__dirname, "../../database/mrpoll-polls.json");
function readDB() {
    try {
        if (!fs.existsSync(dbPath)) {
            fs.mkdirSync(path.dirname(dbPath), { recursive: true });
            fs.writeFileSync(dbPath, "{}");
        }
        const raw = fs.readFileSync(dbPath, "utf8").trim();
        if (!raw) throw new Error("Poll database is empty.");
        const data = JSON.parse(raw);
        if (!data || typeof data !== "object" || Array.isArray(data)) {
            throw new Error("Poll database must contain a JSON object.");
        }
        return data;
    } catch (error) {
        console.error("[MR POLL] Database read failed:", error);
        return null;
    }
}
function writeDB(data) {
    const tmp = dbPath + ".tmp";
    try {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, dbPath);
        return true;
    } catch (error) {
        console.error("[MR POLL] Database write failed:", error);
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}
function optionsFrom(interaction) {
    const values = [];
    for (let i = 1; i <= 10; i++) {
        const value = interaction.options.getString("option" + i);
        if (value?.trim()) values.push(value.trim().slice(0, 80));
    }
    return values;
}
function makeButtons(record, disabled = false) {
    const rows = [];
    const buttons = record.options.map((option, index) =>
        new ButtonBuilder()
            .setCustomId(`mrpoll_vote_${record.messageId}_${index}`)
            .setLabel(`${option.slice(0, 65)} · ${record.votes[index]?.length || 0}`)
            .setStyle(index === 0 ? ButtonStyle.Primary : index === 1 ? ButtonStyle.Secondary : ButtonStyle.Secondary)
            .setDisabled(disabled || record.ended)
    );
    for (let i = 0; i < buttons.length; i += 5) rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
    return rows;
}
async function closePoll(client, record, message, reason = "Poll ended") {
    if (record.ended) return true;
    const endedAt = Date.now();
    const totals = record.options.map((label, i) => ({ label, votes: record.votes[i]?.length || 0 }))
        .sort((a, b) => b.votes - a.votes);
    const totalVotes = totals.reduce((sum, item) => sum + item.votes, 0);
    const results = totals.map((item, i) => `${i + 1}. **${item.label}** — ${item.votes} vote${item.votes === 1 ? "" : "s"}`).join("\n") || "No votes were cast.";
    const embed = new EmbedBuilder()
        .setColor("#3498DB")
        .setTitle("Poll ended")
        .setDescription(`**${record.question}**\n\n${results}\n\n**Total votes:** ${totalVotes}\n**Created by:** <@${record.creatorId}>\n**Status:** ${reason}`)
        .setFooter({ text: record.anonymous ? "Votes were anonymous" : "Final results" })
        .setTimestamp();
    try {
        await message.edit({ embeds: [embed], components: makeButtons(record, true) });
    } catch (error) {
        console.error("[MR POLL] Could not update ended poll:", error);
        return false;
    }

    // Only mark the poll ended after Discord confirms that the result message
    // was updated. Otherwise, the expiry worker must retry on its next pass.
    record.ended = true;
    record.endedAt = endedAt;

    if (!record.anonymous && message.guild && totalVotes > 0) {
        const voterLines = record.options.map((label, i) => {
            const voters = record.votes[i] || [];
            return voters.length ? `**${label}**\n${voters.map(id => `<@${id}>`).join(", ")}` : null;
        }).filter(Boolean);
        if (voterLines.length) {
            await message.startThread({ name: `Poll results - ${record.question.slice(0, 70)}`, autoArchiveDuration: 1440 })
                .then(thread => thread.send({ content: voterLines.join("\n\n").slice(0, 1900) }))
                .catch(() => {});
        }
    }
    return true;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("poll")
        .setDescription("Create and manage polls")
        .addSubcommand(sub => sub.setName("normal").setDescription("Create a yes/no poll")
            .addStringOption(o => o.setName("question").setDescription("Poll question (max 250 characters)").setMaxLength(250).setRequired(true))
            .addBooleanOption(o => o.setName("anonymous").setDescription("Hide voter identities"))
            .addIntegerOption(o => o.setName("duration").setDescription("Hours until the poll ends (1-168)").setMinValue(1).setMaxValue(168)))
        .addSubcommand(sub => {
            sub.setName("strawpoll").setDescription("Create a multiple-choice poll")
                .addStringOption(o => o.setName("question").setDescription("Poll question (max 250 characters)").setMaxLength(250).setRequired(true));
            for (let i = 1; i <= 10; i++) sub.addStringOption(o => o.setName("option" + i).setDescription("Choice " + i).setMaxLength(80).setRequired(i <= 2));
            return sub.addBooleanOption(o => o.setName("anonymous").setDescription("Hide voter identities"))
                .addIntegerOption(o => o.setName("duration").setDescription("Hours until the poll ends (1-168)").setMinValue(1).setMaxValue(168));
        })
        .addSubcommand(sub => {
            sub.setName("thread").setDescription("Create a poll with a discussion thread")
                .addStringOption(o => o.setName("question").setDescription("Poll question (max 250 characters)").setMaxLength(250).setRequired(true));
            for (let i = 1; i <= 10; i++) sub.addStringOption(o => o.setName("option" + i).setDescription("Choice " + i).setMaxLength(80).setRequired(i <= 2));
            return sub.addBooleanOption(o => o.setName("anonymous").setDescription("Hide voter identities"))
                .addIntegerOption(o => o.setName("duration").setDescription("Hours until the poll ends (1-168)").setMinValue(1).setMaxValue(168));
        })
        .addSubcommand(sub => sub.setName("list").setDescription("List active polls in this server"))
        .addSubcommand(sub => sub.setName("end").setDescription("End a poll early")
            .addStringOption(o => o.setName("message_id").setDescription("ID of the poll message").setRequired(true))),

    async execute(interaction) {
        const db = readDB();
        if (!db) {
            return interaction.reply({
                content: "Poll data could not be read safely. No changes were made; check the bot logs before trying again.",
                ephemeral: true
            });
        }
        const sub = interaction.options.getSubcommand();
        const guildId = interaction.guildId;
        if (!guildId) return interaction.reply({ content: "Polls can only be used in a server.", ephemeral: true });

        if (sub === "list") {
            const records = Object.values(db).filter(p => p.guildId === guildId && !p.ended);
            if (!records.length) return interaction.reply({ content: "There are no active polls in this server.", ephemeral: true });
            const embed = new EmbedBuilder().setColor("#3498DB").setTitle("Active polls")
                .setDescription(records.slice(0, 20).map(p => `• **${p.question}** — <#${p.channelId}> ([jump](https://discord.com/channels/${p.guildId}/${p.channelId}/${p.messageId}))`).join("\n"))
                .setFooter({ text: `${records.length} active poll(s)` });
            return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (sub === "end") {
            const messageId = interaction.options.getString("message_id", true).trim();
            const record = db[messageId];
            if (!record || record.guildId !== guildId || record.ended) {
                return interaction.reply({ content: "I couldn't find an active poll with that message ID.", ephemeral: true });
            }
            const isCreator = record.creatorId === interaction.user.id;
            const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages);
            if (!isCreator && !canManage) return interaction.reply({ content: "Only the poll creator or a server manager can end this poll.", ephemeral: true });
            await interaction.deferReply({ ephemeral: true });
            const channel = await interaction.guild.channels.fetch(record.channelId).catch(() => null);
            const message = channel?.isTextBased() ? await channel.messages.fetch(messageId).catch(() => null) : null;
            if (!message) return interaction.editReply({ content: "I couldn't access the poll message. Check my channel permissions." });
            const closed = await closePoll(interaction.client, record, message);
            if (!closed) {
                return interaction.editReply({
                    content: "I couldn't update the poll message, so it remains active and can be retried.",

                });
            }
            db[messageId] = record;
            if (!writeDB(db)) {
                return interaction.editReply({
                    content: "The poll was ended in Discord, but I couldn't save its final status. The automatic expiry check will retry saving it.",

                });
            }
            return interaction.editReply({ content: "Poll ended and results posted." });
        }

        const question = interaction.options.getString("question", true).trim();
        if (!question) return interaction.reply({ content: "Please enter a poll question.", ephemeral: true });
        const anonymous = interaction.options.getBoolean("anonymous") ?? false;
        const durationHours = interaction.options.getInteger("duration");
        let choices = sub === "normal" ? ["Yes", "No"] : optionsFrom(interaction);
        if (choices.length < 2 || choices.length > 10) return interaction.reply({ content: "A poll needs between 2 and 10 choices.", ephemeral: true });
        if (new Set(choices.map(c => c.toLowerCase())).size !== choices.length) return interaction.reply({ content: "Each poll choice must be unique.", ephemeral: true });

        const now = Date.now();
        const record = {
            guildId, channelId: interaction.channelId, creatorId: interaction.user.id,
            question, options: choices, votes: choices.map(() => []), anonymous,
            createdAt: now, endsAt: durationHours ? now + durationHours * 3600000 : null,
            ended: false, type: sub, messageId: null
        };
        const embed = new EmbedBuilder().setColor("#3498DB").setTitle("Poll")
            .setDescription(`**${question}**\n\n${choices.map((c, i) => `**${i + 1}.** ${c}`).join("\n")}\n\nVote using the buttons below.`)
            .addFields({ name: "Created by", value: interaction.user.toString(), inline: true },
                { name: "Voting", value: anonymous ? "Anonymous" : "Public", inline: true },
                { name: "Ends", value: durationHours ? `<t:${Math.floor(record.endsAt / 1000)}:R>` : "Manually", inline: true })
            .setFooter({ text: "San Francisco Roleplay • Polls" }).setTimestamp();
        await interaction.deferReply({ ephemeral: true });

        let message;
        try {
            message = await interaction.channel.send({ embeds: [embed] });
            record.messageId = message.id;
            await message.edit({ components: makeButtons(record) });
        } catch (error) {
            console.error("[MR POLL] Could not create poll message or controls:", error);
            if (message) await message.delete().catch(() => {});
            return interaction.editReply("I couldn't create the poll. Check my permissions in this channel and try again.");
        }

        db[message.id] = record;
        if (!writeDB(db)) {
            await message.delete().catch(() => {});
            return interaction.editReply("I couldn't save the poll, so its message was removed. Please try again.");
        }

        if (sub === "thread") {
            await message.startThread({ name: `Discussion - ${question.slice(0, 80)}`, autoArchiveDuration: 1440 })
                .catch(error => console.error("[MR POLL] Thread creation failed:", error));
        }
        return interaction.editReply({ content: `Poll created: [jump to poll](https://discord.com/channels/${guildId}/${interaction.channelId}/${message.id})` });
    },

    readDB,
    writeDB,
    makeButtons,
    closePoll
};
