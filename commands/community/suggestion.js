const {
    SlashCommandBuilder, PermissionFlagsBits, ChannelType,
    EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle
} = require("discord.js");
const fs = require("fs");
const path = require("path");

const dbPath = path.join(__dirname, "../../database/mrpoll-settings.json");
function readSettings() {
    try {
        if (!fs.existsSync(dbPath)) {
            fs.mkdirSync(path.dirname(dbPath), { recursive: true });
            fs.writeFileSync(dbPath, "{}", "utf8");
        }
        const raw = fs.readFileSync(dbPath, "utf8").trim();
        if (!raw) throw new Error("Suggestion settings file is empty.");
        const value = JSON.parse(raw);
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            throw new Error("Suggestion settings must contain a JSON object.");
        }
        return value;
    } catch (error) {
        console.error("[SUGGESTIONS] Settings read failed; refusing to overwrite saved settings:", error);
        return null;
    }
}
function writeSettings(value) {
    const tmp = dbPath + ".tmp";
    try {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
        fs.renameSync(tmp, dbPath);
        return true;
    } catch (error) {
        console.error("[MR POLL] Settings save failed:", error);
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}
function guildSettings(guildId) {
    const db = readSettings();
    if (!db) return null;
    const stored = db[guildId];
    if (stored !== undefined && stored !== null &&
        (typeof stored !== "object" || Array.isArray(stored))) {
        console.error("[SUGGESTIONS] Invalid settings record for guild", guildId);
        return null;
    }
    return stored || {
        pendingChannel: null, approvedChannel: null, deniedChannel: null,
        createThreads: true, anonymousSubmitter: false, anonymousVotes: false
    };
}
function setGuildSettings(guildId, settings) {
    if (!guildId || !settings || typeof settings !== "object" || Array.isArray(settings)) return false;
    const db = readSettings();
    if (!db) return false;
    db[guildId] = settings;
    return writeSettings(db);
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("suggestion")
        .setDescription("Configure the suggestion system")
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommandGroup(group => group.setName("pending-channel").setDescription("Configure pending suggestions")
            .addSubcommand(sub => sub.setName("set").setDescription("Set the pending suggestions channel")
                .addChannelOption(o => o.setName("channel").setDescription("Channel for new suggestions").addChannelTypes(ChannelType.GuildText).setRequired(true)))
            .addSubcommand(sub => sub.setName("remove").setDescription("Remove the pending suggestions channel")))
        .addSubcommandGroup(group => group.setName("approve-channel").setDescription("Configure approved suggestions")
            .addSubcommand(sub => sub.setName("set").setDescription("Set the approved suggestions channel")
                .addChannelOption(o => o.setName("channel").setDescription("Channel for approved suggestions").addChannelTypes(ChannelType.GuildText).setRequired(true)))
            .addSubcommand(sub => sub.setName("remove").setDescription("Remove the approved suggestions channel")))
        .addSubcommandGroup(group => group.setName("deny-channel").setDescription("Configure denied suggestions")
            .addSubcommand(sub => sub.setName("set").setDescription("Set the denied suggestions channel")
                .addChannelOption(o => o.setName("channel").setDescription("Channel for denied suggestions").addChannelTypes(ChannelType.GuildText).setRequired(true)))
            .addSubcommand(sub => sub.setName("remove").setDescription("Remove the denied suggestions channel")))
        .addSubcommand(sub => sub.setName("threads").setDescription("Toggle discussion threads on suggestions")
            .addBooleanOption(o => o.setName("enabled").setDescription("Create a thread for each suggestion").setRequired(true)))
        .addSubcommand(sub => sub.setName("anonymous-submitter").setDescription("Toggle anonymous suggestion submissions")
            .addBooleanOption(o => o.setName("enabled").setDescription("Hide the submitter's identity on the suggestion post").setRequired(true)))
        .addSubcommand(sub => sub.setName("anonymous-votes").setDescription("Toggle private suggestion voter lists")
            .addBooleanOption(o => o.setName("enabled").setDescription("Show a button to authorized staff to view voters").setRequired(true)))
        .addSubcommand(sub => sub.setName("button").setDescription("Post a button that opens the suggestion form")),

    async execute(interaction) {
        if (!interaction.guild) return interaction.reply({ content: "This command can only be used in a server.", ephemeral: true });
        const settings = guildSettings(interaction.guildId);
        if (!settings) {
            return interaction.reply({
                content: "Saved suggestion settings could not be read safely. No changes were made; check the bot logs.",
                ephemeral: true
            });
        }
        const group = interaction.options.getSubcommandGroup(false);
        const sub = interaction.options.getSubcommand();

        if (group) {
            const key = group === "pending-channel" ? "pendingChannel" : group === "approve-channel" ? "approvedChannel" : "deniedChannel";
            if (sub === "set") {
                const channel = interaction.options.getChannel("channel", true);
                settings[key] = channel.id;
                if (!setGuildSettings(interaction.guildId, settings)) {
                    return interaction.reply({ content: "I couldn't save the suggestion settings. Please try again.", ephemeral: true });
                }
                return interaction.reply({ content: `Suggestion ${group.replace("-channel", "")} channel set to ${channel}.`, ephemeral: true });
            }
            settings[key] = null;
            if (!setGuildSettings(interaction.guildId, settings)) {
                return interaction.reply({ content: "I couldn't save the suggestion settings. Please try again.", ephemeral: true });
            }
            return interaction.reply({ content: `Removed the configured ${group.replace("-channel", "")} suggestion channel.`, ephemeral: true });
        }

        if (sub === "threads") settings.createThreads = interaction.options.getBoolean("enabled", true);
        else if (sub === "anonymous-submitter") settings.anonymousSubmitter = interaction.options.getBoolean("enabled", true);
        else if (sub === "anonymous-votes") settings.anonymousVotes = interaction.options.getBoolean("enabled", true);
        else if (sub === "button") {
            await interaction.deferReply({ ephemeral: true });
            const embed = new EmbedBuilder().setColor("#3498DB").setTitle("Submit a suggestion")
                .setDescription("Use the button below to submit a suggestion for San Francisco Roleplay.");
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId("mrpoll_suggestion_open").setLabel("Submit suggestion").setStyle(ButtonStyle.Primary)
            );
            try {
                await interaction.channel.send({ embeds: [embed], components: [row] });
            } catch (error) {
                console.error("[SUGGESTIONS] Could not post suggestion panel:", error);
                return interaction.editReply("I couldn't post the suggestion panel. Check the bot's permissions in this channel.");
            }
            return interaction.editReply("Suggestion panel posted.");
        } else return interaction.reply({ content: "Unknown suggestion setting.", ephemeral: true });

        if (!setGuildSettings(interaction.guildId, settings)) {
            return interaction.reply({ content: "I couldn't save the suggestion settings. Please try again.", ephemeral: true });
        }
        const label = sub === "threads" ? "Discussion threads" : sub === "anonymous-submitter" ? "Anonymous submissions" : "Anonymous vote lists";
        return interaction.reply({ content: `${label} ${settings[sub === "threads" ? "createThreads" : sub === "anonymous-submitter" ? "anonymousSubmitter" : "anonymousVotes"] ? "enabled" : "disabled"}.`, ephemeral: true });
    },

    readSettings,
    writeSettings,
    guildSettings,
    setGuildSettings
};
