const dns = require('node:dns').promises;
const net = require('node:net');

function isLocalAllowed() {
  return process.env.ALLOW_LOCAL_AI_ENDPOINTS === 'true';
}

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').replace(/^\[|\]$/g, '').toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIpv4(ip);
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/.test(ip)) return true; // link-local fe80::/10
    if (ip.startsWith('ff')) return true; // multicast
    const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Mapped) return isPrivateIpv4(v4Mapped[1]);
    return false;
  }
  return true;
}

function validateUrlFormat(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid AI provider URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('AI provider URL must use http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('AI provider URL must not contain embedded credentials.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!isLocalAllowed()) {
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname === 'metadata.google.internal'
    ) {
      throw new Error('Local or internal AI provider hostnames are disabled.');
    }
    if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
      throw new Error('Private or reserved IP addresses are not allowed for AI provider URLs.');
    }
  }
  return parsed;
}

/** Validate an outbound AI provider URL and its DNS resolution against SSRF targets. */
async function assertSafeOutboundUrl(rawUrl) {
  const parsed = validateUrlFormat(rawUrl);
  if (isLocalAllowed()) {
    return parsed.toString();
  }
  const hostname = parsed.hostname;
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Private or reserved IP addresses are not allowed for AI provider URLs.');
    }
    return parsed.toString();
  }
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not resolve AI provider hostname "${hostname}".`);
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error(`No DNS records found for "${hostname}".`);
  }
  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error('AI provider hostname resolves to a private or reserved IP address.');
    }
  }
  return parsed.toString();
}

module.exports = {
  validateUrlFormat,
  assertSafeOutboundUrl,
  isPrivateOrReservedIp,
};
