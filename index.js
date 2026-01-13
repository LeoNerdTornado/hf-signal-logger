        require("dotenv").config();
        const { Client, GatewayIntentBits } = require("discord.js");

        const client = new Client({
          intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
          ],
        });

        /* ===============================
           CONFIG
        ================================ */
        const SIGNAL_CHANNEL = "signal-log";
        const RANK_CHANNEL = "rank-signal";

        /* ===============================
           SIGNAL LIMITS
        ================================ */
        const SILENCE_CHANNELS = ["🎭-status1-legit-room", "🎭-status1-doctrine-room"];
        const SILENCE_LIMIT = 3;
        const SILENCE_WINDOW = 30_000;

        const RESIST_LIMIT = 2;
        const RESIST_WINDOW = 120_000;

        const SPAM_LIMIT = 7;
        const SPAM_WINDOW = 5_000;

        const DEFER_LIMIT = 3;
        const DEFER_WINDOW = 10_000;

        const REACT_LIMIT = 3;
        const REACT_GAP = 1_200;

        const MENTION_LIMIT = 3;
        const MENTION_WINDOW = 10_000;

        const QUOTE_LIMIT = 5;
        const QUOTE_WINDOW = 60_000;

        const LINK_LIMIT = 3;
        const LINK_WINDOW = 20_000;

        const EDIT_LIMIT = 3;
        const EDIT_WINDOW = 30_000;

        /* ===============================
           TRACKERS
        ================================ */
        const buckets = {
          silence: new Map(),
          resist: new Map(),
          spam: new Map(),
          defer: new Map(),
          react: new Map(),
          mention: new Map(),
          quote: new Map(),
          link: new Map(),
          edit: new Map(),
        };

        const silenceFlag = new Map();

        /* ===============================
           RANK DATABASE
        ================================ */
        const rankDB = new Map();
        /*
         userId → {
           identity,
           authority,
           signals,
           maxNorm
         }
        */

        function identityOf(member) {
          const ids = [
            "Observer",
            "Pattern Seeker",
            "Recon Cadet",
            "Analyst",
            "Operative",
            "Doctrine Commander",
          ];
          return ids.find(r => member.roles.cache.some(x => x.name === r)) || "Observer";
        }

        function authorityOf(member) {
          const auth = [
            "Session Authority",
            "Doctrine Recorder",
            "Stress Arbiter",
            "Silence Enforcer",
            "Extraction Validator",
          ];
          return auth.find(r => member.roles.cache.some(x => x.name === r)) || "—";
        }

        function registerSignal(userId, member) {
          if (!rankDB.has(userId)) {
            rankDB.set(userId, {
              identity: identityOf(member),
              authority: authorityOf(member),
              signals: 0,
              maxNorm: 100,
            });
          }
          rankDB.get(userId).signals++;
        }

        function push(map, userId, now, window) {
          if (!map.has(userId)) map.set(userId, []);
          const arr = map.get(userId);
          arr.push(now);
          while (arr.length && now - arr[0] > window) arr.shift();
          return arr.length;
        }

        function logSignal(guild, msg) {
          const ch = guild.channels.cache.find(c => c.name === SIGNAL_CHANNEL);
          if (ch) ch.send(msg);
        }

        /* ===============================
           MESSAGE CREATE
        ================================ */
        client.on("messageCreate", async (m) => {
          if (m.author.bot || !m.guild) return;
          const now = Date.now();
          const u = m.author.id;

          /* Silence */
          if (SILENCE_CHANNELS.includes(m.channel.name)) {
            if (push(buckets.silence, u, now, SILENCE_WINDOW) === SILENCE_LIMIT) {
              silenceFlag.set(u, now);
              logSignal(m.guild, `🕳️ Silence Violation — <@${u}>`);
              registerSignal(u, m.member);
              buckets.silence.delete(u);
            }
          }

          /* Silence Resistance */
          if (silenceFlag.has(u) && now - silenceFlag.get(u) <= RESIST_WINDOW) {
            if (push(buckets.resist, u, now, RESIST_WINDOW) === RESIST_LIMIT) {
              logSignal(m.guild, `🧱 Silence Resistance — <@${u}>`);
              registerSignal(u, m.member);
              silenceFlag.delete(u);
              buckets.resist.delete(u);
            }
          }

          /* Spam War */
          if (push(buckets.spam, u, now, SPAM_WINDOW) === SPAM_LIMIT) {
            logSignal(m.guild, `🚨 Spam War — <@${u}>`);
            registerSignal(u, m.member);
            buckets.spam.delete(u);
          }

          /* Deferred Response */
          if (!m.reference) {
            if (push(buckets.defer, u, now, DEFER_WINDOW) === DEFER_LIMIT) {
              logSignal(m.guild, `⏳ Deferred Response — <@${u}>`);
              registerSignal(u, m.member);
              buckets.defer.delete(u);
            }
          }

          /* Rapid Reaction */
          if (m.reference) {
            if (push(buckets.react, u, now, REACT_GAP * REACT_LIMIT) >= REACT_LIMIT) {
              logSignal(m.guild, `⚡ Rapid Reaction — <@${u}>`);
              registerSignal(u, m.member);
              buckets.react.delete(u);
            }
          }

          /* Mentions */
          const mentions = m.mentions.users.size + m.mentions.roles.size;
          if (mentions && push(buckets.mention, u, now, MENTION_WINDOW) >= MENTION_LIMIT) {
            logSignal(m.guild, `📣 Mention Burst — <@${u}>`);
            registerSignal(u, m.member);
            buckets.mention.delete(u);
          }

          /* Quotes */
          let inCode = false;
          const quotes = m.content.split("\n").filter(l => {
            if (l.startsWith("```")) inCode = !inCode;
            return !inCode && l.trim().startsWith(">");
          }).length;

          if (quotes && push(buckets.quote, u, now, QUOTE_WINDOW) >= QUOTE_LIMIT) {
            logSignal(m.guild, `🧾 Quote Overuse — <@${u}>`);
            registerSignal(u, m.member);
            buckets.quote.delete(u);
          }

          /* Links */
          if (m.content.match(/https?:\/\//)) {
            if (push(buckets.link, u, now, LINK_WINDOW) >= LINK_LIMIT) {
              logSignal(m.guild, `🔗 External Link Flood — <@${u}>`);
              registerSignal(u, m.member);
              buckets.link.delete(u);
            }
          }
        });

        /* ===============================
           MULTI-EDIT PRESSURE
        ================================ */
        client.on("messageUpdate", async (o, n) => {
          if (!n.guild || n.author?.bot) return;
          if (o.content === n.content) return;

          const now = Date.now();
          const u = n.author.id;

          if (push(buckets.edit, u, now, EDIT_WINDOW) === EDIT_LIMIT) {
            logSignal(n.guild, `✏️ Multi-Edit Pressure — <@${u}>`);
            registerSignal(u, n.member);
            buckets.edit.delete(u);
          }
        });

        /* ===============================
           RANK SNAPSHOT
        ================================ */
        client.on("messageCreate", async (m) => {
          if (m.author.bot) return;
          if (m.channel.name !== RANK_CHANNEL) return;
          if (m.content.toLowerCase() !== "hf-signal-logger") return;

          const rows = [...rankDB.entries()].map(([id, d]) => ({
            id,
            identity: d.identity,
            authority: d.authority,
            ratio: Math.round((d.signals / d.maxNorm) * 100),
            used: d.signals,
            max: d.maxNorm,
          }));

          rows.sort((a, b) => a.ratio - b.ratio);

          let out =
            "📊 **HF Signal Discipline Snapshot**\n" +
            "_Lowest pressure first • ≤30% acceptable_\n\n";

          rows.slice(0, 15).forEach((r, i) => {
            const color = r.ratio <= 30 ? "🟢" : r.ratio <= 60 ? "🟡" : "🔴";
            out +=
              `${i + 1}. ${color} <@${r.id}>\n` +
              `   Identity: **${r.identity}**\n` +
              `   Authority: **${r.authority}**\n` +
              `   Pressure: **${r.ratio}%** (${r.used}/${r.max})\n\n`;
          });

          m.channel.send(out || "No data yet.");
        });

        client.login(process.env.BOT_TOKEN);