const { domainToASCII } = require("url");

function domainOf(input) {
  try {
    const url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`,
    );
    return domainToASCII(url.hostname.toLowerCase().replace(/\.$/, ""));
  } catch {
    return null;
  }
}

function parseDomain(input) {
  // Only a hostname, never a URL/path/userinfo/wildcard. Exact matches prevent whitelist lookalikes.
  if (/[/\\:@?#%\s*]/u.test(input)) return null;
  const domain = domainToASCII(input.trim().toLowerCase().replace(/\.$/, ""));
  if (
    !domain ||
    domain.length > 253 ||
    !domain.includes(".") ||
    !domain
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return null;
  return domain;
}

function findLinks(text) {
  const normalized = text
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, "");
  if (!/[.:]/.test(normalized)) return [];
  // Text/captions only. Bound scheme length to avoid quadratic scans on long plain tokens.
  const pattern =
    /(?:[a-z][a-z0-9+.-]{0,20}:\/\/[^\s<>"']+|(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62}[\p{L}\p{N}])?\.)+(?:[\p{L}]{2,63}|xn--[a-z0-9-]+)(?::\d{1,5})?(?:[/?#][^\s<>"']*)?|(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?:[/?#][^\s<>"']*)?)/giu;
  return [...normalized.matchAll(pattern)].map((match) =>
    match[0].replace(/[),.!?;\]}]+$/, ""),
  );
}

module.exports = { domainOf, parseDomain, findLinks };
