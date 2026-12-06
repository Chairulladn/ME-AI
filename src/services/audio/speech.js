const SLANG_MAP = {
  gw: "gue",
  gua: "gue",
  gue: "gue",
  lu: "elo",
  yg: "yang",
  dgn: "dengan",
  utk: "untuk",
  bgt: "banget",
  gk: "nggak",
  gak: "nggak",
  ga: "nggak",
  ngga: "nggak",
  tdk: "tidak",
  kalo: "kalau",
  kl: "kalau",
  krn: "karena",
  tp: "tapi",
  tpi: "tapi",
  udh: "udah",
  udah: "udah",
  sdh: "sudah",
  blm: "belum",
  blum: "belum",
  bisa: "bisa",
  bs: "bisa",
  bkn: "bukan",
  jd: "jadi",
  jdi: "jadi",
  lg: "lagi",
  lgi: "lagi",
  org: "orang",
  orng: "orang",
  gmn: "gimana",
  gmna: "gimana",
  knp: "kenapa",
  knpa: "kenapa",
  emg: "emang",
  emng: "emang",
  sm: "sama",
  ama: "sama",
  dr: "dari",
  pdhl: "padahal",
  skrg: "sekarang",
  skrng: "sekarang",
  bsk: "besok",
  kmrn: "kemarin",
  aj: "aja",
  aja: "aja",
  doang: "doang",
  dlu: "dulu",
  dl: "dulu",
  trs: "terus",
  trus: "terus",
  dll: "dan lain-lain",
  dsb: "dan sebagainya",
  dst: "dan seterusnya",
  yth: "yang terhormat",
  tgl: "tanggal",
  bln: "bulan",
  thn: "tahun",
  jam: "jam",
  mnt: "menit",
  dtk: "detik",
  rb: "ribu",
  jt: "juta",
  mkn: "makan",
  tmn: "teman",
  ank: "anak",
  bnyk: "banyak",
  byk: "banyak",
  sdkt: "sedikit",
  dkt: "dekat",
  jgn: "jangan",
  hrs: "harus",
  msh: "masih",
  spt: "seperti",
  kyk: "kayak",
  kek: "kayak",
  gt: "gitu",
  gitu: "gitu",
  gn: "gini",
  gini: "gini",
};

const SLANG_REGEX = new RegExp(
  `\\b(${Object.keys(SLANG_MAP)
    .map((k) => k.trim())
    .join("|")})\\b`,
  "gi",
);

function prepareSpeech(text) {
  return String(text)
    .replace(/```[\s\S]*?```/g, " Bagian kode sebaiknya dibaca lewat teks. ")
    .replace(/\[([^\]]+)\]\([^\s)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " tautan ")
    .replace(/\b(?:ME[\s-]*BOT|ME[\s-]*AI|Mie[\s-]*(?:AI|BOT))\b/gi, "em i bot")
    .replace(/(\d)\s*\*\s*(?=\d)/g, "$1 kali ")
    .replace(/(\p{L})\s*\/\s*(\p{L})/gu, "$1 atau $2")
    .replace(/[—–]+/g, ", ")
    .replace(/\s+-\s+/g, ", ")
    .replace(/\.{2,}/g, ", ")
    .replace(/[*_`#~]/g, "")
    .replace(
      /[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]/gu,
      "",
    )
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/^\s*(\d+)\.\s+/gm, "$1, ")
    .replace(/\b(?:wkwk(?:wk)*|haha(?:ha)*|hehe(?:he)*)\b/gi, "haha")
    .replace(SLANG_REGEX, (word) => SLANG_MAP[word.toLowerCase()] || word)
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .trim();
}

function splitSpeech(text, maxLength = 450) {
  const chunks = [];
  let rest = text.trim();
  while (rest.length > maxLength) {
    const head = rest.slice(0, maxLength + 1);
    let cut = -1;
    for (const match of head.matchAll(/[.!?](?:\s|$)/g)) cut = match.index + 1;
    if (cut < maxLength / 3) cut = head.lastIndexOf(" ", maxLength);
    if (cut <= 0) {
      cut = maxLength;
      // Do not split a UTF-16 surrogate pair.
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
    }
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function prosody(env = process.env) {
  const rate = env.TTS_RATE || "+3%";
  const pitch = env.TTS_PITCH || "+0Hz";
  if (!/^[+-]\d{1,2}%$/.test(rate) || Math.abs(parseInt(rate)) > 20)
    throw Error("TTS_RATE harus -20% sampai +20%");
  if (!/^[+-]\d{1,2}Hz$/.test(pitch) || Math.abs(parseInt(pitch)) > 20)
    throw Error("TTS_PITCH harus -20Hz sampai +20Hz");
  return { rate, pitch };
}

function escapeXml(text) {
  return text.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
}

module.exports = { prepareSpeech, splitSpeech, prosody, escapeXml };
