// GERBANG POOL RESMI: apakah pool ini benar-benar dibuat pump.fun saat koin lulus?
//
// Siapa pun bisa membuat pool di PumpSwap untuk koin apa pun, termasuk koin beralamat "...pump" yang
// tidak pernah lulus dari pump.fun. Pembuat pool seperti itu memegang token LP, jadi bisa mencabut
// seluruh likuiditas dalam satu transaksi (brrrrrr & SATOSHI, 21 Des 2026).
// Pool resmi: pool.creator = alamat otoritas pump.fun untuk koin itu (PDA "pool-authority" + mint).
import { createHash } from 'node:crypto';

export const PUMP_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const PUMPSWAP_PROGRAM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

export function b58decode32(s) {
  let n = 0n;
  for (const ch of s) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('alamat tidak valid');
    n = n * 58n + BigInt(i);
  }
  const out = Buffer.alloc(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 255n);
    n >>= 8n;
  }
  if (n) throw new Error('alamat tidak valid');
  return out;
}

// Titik di kurva ed25519? PDA adalah hash pertama yang TIDAK di kurva.
const P = 2n ** 255n - 19n;
function pow(b, e) {
  let r = 1n;
  b %= P;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return r;
}
const D = ((P - 121665n) * pow(121666n, P - 2n)) % P;
function onCurve(bytes) {
  const le = Buffer.from(bytes);
  le[31] &= 127;
  const y = BigInt('0x' + le.reverse().toString('hex')) % P;
  const y2 = (y * y) % P;
  const x2 = ((y2 - 1n + P) * pow(D * y2 + 1n, P - 2n)) % P;
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}

export function findPda(seeds, program) {
  const prog = b58decode32(program);
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256').update(Buffer.concat([...seeds, Buffer.from([bump]), prog, Buffer.from('ProgramDerivedAddress')])).digest();
    if (!onCurve(h)) return b58encode(h);
  }
  throw new Error('PDA tidak ketemu');
}

export const poolAuthority = (mint) => findPda([Buffer.from('pool-authority'), b58decode32(mint)], PUMP_PROGRAM);

// Alamat pool resmi (index 0). Dipakai di tes untuk mencocokkan dengan alamat pool asli.
export const officialPool = (mint, quote = 'So11111111111111111111111111111111111111112') =>
  findPda([Buffer.from('pool'), Buffer.from([0, 0]), b58decode32(poolAuthority(mint)), b58decode32(mint), b58decode32(quote)], PUMPSWAP_PROGRAM);

// Akun pool PumpSwap: creator di offset 11, base_mint 43, pool_base_token_account 139, coin_creator 211.
export function parsePool(base64) {
  const buf = Buffer.from(base64, 'base64');
  if (buf.length < 243) return null;
  const key = (o) => b58encode(buf.subarray(o, o + 32));
  return { creator: key(11), baseMint: key(43), poolBaseTokenAccount: key(139), coinCreator: key(211) };
}

// Hasil: { ok, why, pool }. ok = false kalau pool-nya bukan pool resmi pump.fun.
export function judgePool(mint, account) {
  if (account?.owner !== PUMPSWAP_PROGRAM) return { ok: false, why: 'pool bukan PumpSwap', pool: null };
  const pool = account.data?.[0] ? parsePool(account.data[0]) : null;
  if (!pool) return { ok: false, why: 'isi pool tidak terbaca', pool: null };
  if (pool.baseMint !== mint) return { ok: false, why: 'pool terbalik, dibuat sendiri (bukan hasil lulus pump.fun)', pool: null };
  if (pool.creator !== poolAuthority(mint)) return { ok: false, why: 'pool dibuat wallet pribadi, likuiditas bisa dicabut', pool };
  return { ok: true, why: '', pool };
}
