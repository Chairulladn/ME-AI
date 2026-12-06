// Policy indicators, not signatures of all WhatsApp crash exploits.
function detectVirtex(text) {
  if (text.length >= 50000) return "teks melebihi 50.000 unit UTF-16";
  let suspicious = 0,
    run = 0;
  for (const char of text) {
    const abnormal =
      // eslint-disable-next-line no-control-regex -- Control characters are the signals this detector intentionally examines.
      /[\p{M}\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/u.test(
        char,
      );
    if (abnormal) {
      suspicious++;
      run++;
    } else run = 0;
    if (run >= 64) return "rangkaian karakter kontrol/mark berlebihan";
  }
  if (suspicious >= 512 && suspicious / text.length >= 0.3)
    return "kepadatan karakter kontrol/mark berlebihan";
  return null;
}

module.exports = { detectVirtex };
