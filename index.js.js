const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const { MongoClient } = require('mongodb');

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const MONGO_URI = process.env.MONGO_URI;

// --- ZMĚNA CENY ZDE ---
const CENA_ZA_DIL = 400; 
const CENA_OPRAVA = 12000;

// ── Názvy Discord rolí (musí přesně odpovídat názvům rolí na serveru) ────────
const ROLE_MAJITEL    = '👑│Majitel';
const ROLE_MANAZER    = '⭐️│Manažer';
const ROLE_HL_MECH    = '⚙️│Hl. Mechanik';
const ROLE_MECH       = '🔧│Mechanik';
const ROLE_ZK_MECH    = '🔨│Zk. Mechanik';

// Koeficienty výplaty podle Discord role
const KOEFICIENTY = {
  [ROLE_MAJITEL]:  0.70,
  [ROLE_MANAZER]:  0.65,
  [ROLE_HL_MECH]:  0.45,
  [ROLE_MECH]:     0.40,
  [ROLE_ZK_MECH]:  0.35,
};

// ── Helpers pro role ──────────────────────────────────────────────────────────
function hasBossRole(member) {
  return member.roles.cache.some(r =>
    r.name === ROLE_MAJITEL || r.name === ROLE_MANAZER
  );
}

function getMechRole(member) {
  for (const role of [ROLE_MAJITEL, ROLE_MANAZER, ROLE_HL_MECH, ROLE_MECH, ROLE_ZK_MECH]) {
    if (member.roles.cache.some(r => r.name === role)) return role;
  }
  return null;
}

function hasAnyBotRole(member) {
  return hasBossRole(member) || getMechRole(member) !== null;
}

// ── MongoDB ───────────────────────────────────────────────────────────────────
let db;
async function connectDB() {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  db = client.db('mechanik-bot');
  console.log('✅ MongoDB připojeno');
}

async function getEmployee(userId, username) {
  const col = db.collection('employees');
  let emp = await col.findOne({ userId });
  if (!emp) {
    emp = { userId, username, tunings: [], opravy: [] };
    await col.insertOne(emp);
  }
  return emp;
}

async function saveEmployee(userId, data) {
  await db.collection('employees').updateOne({ userId }, { $set: data });
}

// ── Výpočty ───────────────────────────────────────────────────────────────────
function fmt(n) { return `$${Number(n).toLocaleString()}`; }

function calculateFaktura(emp) {
  const t = emp.tunings.reduce((s, x) => s + x.dilu * x.cena, 0);
  const o = emp.opravy.reduce((s, x) => s + x.cena, 0);
  return t + o;
}

// ── Discord bot ───────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once('ready', () => console.log(`✅ Bot online: ${client.user.tag}`));

client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.member) return;

  const args = message.content.trim().split(/\s+/);
  const cmd  = args[0].toLowerCase();

  if (!['!tuning','!oprava','!výplata','!vyplata','!stav','!help','!pomoc'].includes(cmd)) return;

  // Zkontroluj zda má vůbec nějakou roli bota
  if (!hasAnyBotRole(message.member)) {
    return message.reply('❌ Nemáš oprávnění používat tohoto bota.');
  }

  const isBoss = hasBossRole(message.member);

  // ── !help ─────────────────────────────────────────────────────────────────
  if (cmd === '!help' || cmd === '!pomoc') {
    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle('📋 Příkazy bota')
      .addFields(
        { name: '`!tuning <dílů> [cena]`', value: 'Zaznamenání tuningu' },
        { name: '`!oprava [cena]`',         value: 'Zaznamenání opravy' },
      );

    if (isBoss) {
      embed.addFields(
        { name: '`!výplata @uživatel`', value: 'Zobrazí a resetuje výplatu zaměstnance' },
        { name: '`!stav @uživatel`',    value: 'Aktuální záznamy zaměstnance' },
      );
    }

    return message.reply({ embeds: [embed] });
  }

  // ── !tuning <dílů> [cena] ─────────────────────────────────────────────────
  if (cmd === '!tuning') {
    const dilu = parseInt(args[1]);
    const cena = parseInt(args[2]) || CENA_ZA_DIL;

    if (isNaN(dilu) || dilu <= 0)
      return message.reply('❌ Použití: `!tuning <počet_dílů> [cena_za_díl]`');

    const emp = await getEmployee(message.author.id, message.author.username);
    emp.tunings.push({ dilu, cena, timestamp: Date.now() });
    await saveEmployee(message.author.id, { tunings: emp.tunings });

    const embed = new EmbedBuilder()
      .setColor(0x00b4d8)
      .setTitle('✅ Tuning zaznamenaný')
      .addFields(
        { name: 'Počet dílů',   value: `${dilu}`,              inline: true },
        { name: 'Cena za díl',  value: fmt(cena),              inline: true },
        { name: '\u200b',       value: '\u200b',               inline: true },
        { name: 'Faktura',      value: fmt(dilu * cena),       inline: true },
        { name: 'Celkem tunin.', value: `${emp.tunings.length}x`, inline: true },
        { name: 'Základ celkem', value: fmt(calculateFaktura(emp)), inline: true },
      )
      .setFooter({ text: `${message.guild?.name} • ${new Date().toLocaleString('cs-CZ')}` });

    return message.reply({ embeds: [embed] });
  }

  // ── !oprava [cena] ────────────────────────────────────────────────────────
  if (cmd === '!oprava') {
    const cena = parseInt(args[1]) || CENA_OPRAVA;

    const emp = await getEmployee(message.author.id, message.author.username);
    emp.opravy.push({ cena, timestamp: Date.now() });
    await saveEmployee(message.author.id, { opravy: emp.opravy });

    const embed = new EmbedBuilder()
      .setColor(0xf4a261)
      .setTitle('🔧 Oprava zaznamenaná')
      .addFields(
        { name: 'Cena opravy',   value: fmt(cena),               inline: true },
        { name: 'Počet oprav',   value: `${emp.opravy.length}x`, inline: true },
        { name: 'Základ celkem', value: fmt(calculateFaktura(emp)), inline: true },
      )
      .setFooter({ text: `${message.guild?.name} • ${new Date().toLocaleString('cs-CZ')}` });

    return message.reply({ embeds: [embed] });
  }

  // ── !výplata @uživatel (pouze Majitel / Manažer) ──────────────────────────
  if (cmd === '!výplata' || cmd === '!vyplata') {
    if (!isBoss)
      return message.reply('❌ Tento příkaz mohou používat pouze Majitel a Manažer.');

    const target = message.mentions.members?.first();
    if (!target)
      return message.reply('❌ Použití: `!výplata @uživatel`');

    const mechRole = getMechRole(target);
    if (!mechRole)
      return message.reply('❌ Tento uživatel nemá roli mechanika.');

    const koef = KOEFICIENTY[mechRole];
    const emp  = await getEmployee(target.id, target.user.username);
    const d    = calculateFaktura(emp);
    const k    = Math.round(d * 0.9 * koef);

    // Reset záznamů
    await saveEmployee(target.id, { tunings: [], opravy: [] });

    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle(`💰 Výplata — ${target.user.username}`)
      .setDescription(`Role: **${mechRole}**`)
      .addFields(
        { name: 'Základ faktury', value: fmt(d),  inline: true },
        { name: 'Koeficient',     value: `0.9 × ${koef}`, inline: true },
        { name: 'Výplata',        value: `**${fmt(k)}**`, inline: true },
      )
      .setFooter({ text: `Záznamy resetovány • ${new Date().toLocaleString('cs-CZ')}` });

    return message.reply({ embeds: [embed] });
  }

  // ── !stav @uživatel (pouze Majitel / Manažer) ─────────────────────────────
  if (cmd === '!stav') {
    if (!isBoss)
      return message.reply('❌ Tento příkaz mohou používat pouze Majitel a Manažer.');

    const target = message.mentions.members?.first();
    if (!target)
      return message.reply('❌ Použití: `!stav @uživatel`');

    const mechRole = getMechRole(target);
    const emp = await getEmployee(target.id, target.user.username);
    const d   = calculateFaktura(emp);
    const koef = mechRole ? KOEFICIENTY[mechRole] : 0;
    const k   = Math.round(d * 0.9 * koef);

    const embed = new EmbedBuilder()
      .setColor(0x9b59b6)
      .setTitle(`📊 Stav — ${target.user.username}`)
      .addFields(
        { name: 'Role',          value: mechRole ?? 'Neznámá', inline: true },
        { name: 'Počet tuningu', value: `${emp.tunings.length}x`, inline: true },
        { name: 'Počet oprav',   value: `${emp.opravy.length}x`,  inline: true },
        { name: 'Základ faktury', value: fmt(d), inline: true },
        { name: 'Odh. výplata',  value: fmt(k), inline: true },
      )
      .setFooter({ text: new Date().toLocaleString('cs-CZ') });

    return message.reply({ embeds: [embed] });
  }
});

connectDB().then(() => client.login(DISCORD_TOKEN));