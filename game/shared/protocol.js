// Messages between the client and the server. Every message is JSON {t, ...};
// the server validates each client message with the validator for its type
// and drops anything that fails.
import { PROTOCOL_VERSION, PAINTS, TEAMS } from './constants.js';

export { PROTOCOL_VERSION };

// Close codes.
export const CLOSE = {
  FULL: 4001, PASSWORD: 4002, VERSION: 4003, BAD: 4004, KICKED: 4005, IDLE: 4006, REPLACED: 4007, FLOOD: 4008,
};

const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// Trim a display name: printable characters, 1 to 16 long.
export function cleanName(s) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
}
export function cleanChat(s) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

const HOST_CMDS = new Set(['next', 'lock', 'restart', 'bots', 'botCount', 'botSkill', 'hvb', 'kick', 'password']);
const TEST_CMDS = new Set(['tick', 'spawnAt', 'giveMod', 'setPhase', 'addBot', 'endRound', 'setHp', 'clearBots', 'setTimer']);

// Validators: return true when the message is well formed.
export const validate = {
  hello: m => isInt(m.v, 0, 1e6) && isStr(m.build ?? '', 40) && isStr(m.name, 64)
    && (m.paint === undefined || isInt(m.paint, 0, PAINTS.length - 1))
    && (m.team === undefined || m.team === 'auto' || Object.hasOwn(TEAMS, m.team))
    && (m.token === undefined || isStr(m.token, 64)) && (m.pass === undefined || isStr(m.pass, 64))
    && (m.host === undefined || isStr(m.host, 64)) && (m.test === undefined || isStr(m.test, 64)),
  in: m => isInt(m.s, 0, 2 ** 31) && isInt(m.b, 0, 127) && (m.f === undefined || m.f === 0 || m.f === 1) && isNum(m.y) && Math.abs(m.y) < 100 && isNum(m.d) && m.d >= 0 && m.d < 1000,
  // r: the client's round-trip estimate (s), for servers without protocol pings.
  ping: m => isNum(m.c) && (m.r === undefined || isNum(m.r)),
  chat: m => isStr(m.text, 400),
  quick: m => isInt(m.i, 0, 5),
  team: m => Object.hasOwn(TEAMS, m.team),
  selfDestruct: () => true,
  pause: m => typeof m.on === 'boolean',
  host: m => isStr(m.cmd, 16) && HOST_CMDS.has(m.cmd) && (m.arg === undefined || isStr(m.arg, 64) || isNum(m.arg) || typeof m.arg === 'boolean'),
  test: m => isStr(m.cmd, 16) && TEST_CMDS.has(m.cmd) && (m.args === undefined || (Array.isArray(m.args) && m.args.length <= 8 && m.args.every(a => isNum(a) || isStr(a, 32) || typeof a === 'boolean'))) && (m.id === undefined || isInt(m.id, 0, 1e9)),
};

export const QUICK_CHAT = ['Nice shot!', 'Help!', 'Go go go', 'Oops', 'GG', 'Beacon!'];

// Parse and validate a raw client message. Returns the message or null.
export function parseClient(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return null;
  const v = validate[m.t];
  if (!v) return null;
  try { return v(m) ? m : null; } catch { return null; }
}

// Remote tank row flags.
export const FLAG = { ALIVE: 1, SHIELD: 2, CARRY: 4, HOP_AIR: 8, BULWARK: 16, NITRO: 32, TWIN: 64, FIRED: 128 };

const r2 = v => Math.round(v * 100) / 100;
const r3 = v => Math.round(v * 1000) / 1000;
export const packRow = (id, t, flags, spawnId) => [id, r2(t.x), r2(t.y), r2(t.z), r3(t.rot), r3(t.tYaw), r3(t.pitch), Math.ceil(t.hp), flags, spawnId];
