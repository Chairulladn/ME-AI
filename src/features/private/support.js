function getSupportPhone() {
  const configured = (process.env.SUPPORT_PHONE || process.env.OWNER || "")
    .split(",")
    .map((entry) => entry.trim())
    .find((entry) => /^\d+(?::\d+)?(?:@s\.whatsapp\.net)?$/i.test(entry));
  return configured ? configured.split("@")[0].split(":")[0] : "6282258868276";
}

async function handleProblem(sock, from) {
  const phone = getSupportPhone();
  const name = process.env.SUPPORT_NAME || "Chairul";
  await sock.sendMessage(from, { text: "kalo ada problem chat nomor ini 🥱" });
  await sock.sendPresenceUpdate("composing", from);
  await sock.sendMessage(from, {
    contacts: {
      displayName: "Me",
      contacts: [
        {
          displayName: "Me",
          vcard: `BEGIN:VCARD\nVERSION:3.0\nFN:${name}\nTEL;type=CELL;type=VOICE;waid=${phone}:${phone}\nEND:VCARD`,
        },
      ],
    },
  });
}

module.exports = { handleProblem };
