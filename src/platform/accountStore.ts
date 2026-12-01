import type { PersonalityBotId } from '../engine/personalityBots';

export interface PlayerProfile {
  id: string;
  username: string;
  email: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  avatar: string | null;
  displayName: string;
  elo: number;
  bestElo: number;
  wins: number;
  losses: number;
  draws: number;
  accuracyTotal: number;
  accuracyGames: number;
  preferredBotId: PersonalityBotId | null;
  keepSignedIn: boolean;
}

export interface PublicPlayerProfile {
  username: string;
  name: string;
  elo: number;
  eloCategory: string;
  averageAccuracy: number | null;
  wins: number;
  losses: number;
  draws: number;
  avatar: string | null;
}

export interface PasswordRequirement {
  label: string;
  valid: boolean;
}

export const ACCOUNT_STORAGE_KEY = 'xadrez-base-accounts-v1';
export const ACCOUNT_SESSION_KEY = 'xadrez-base-session-v1';
export const ACCOUNT_REMEMBER_KEY = 'xadrez-base-remember-v1';
const PBKDF2_ITERATIONS = 120_000;

export function passwordRequirements(password: string): PasswordRequirement[] {
  return [
    { label: 'Pelo menos 8 caracteres', valid: password.length >= 8 },
    { label: 'Pelo menos 1 letra maiúscula', valid: /[A-Z]/.test(password) },
    { label: 'Pelo menos 1 letra minúscula', valid: /[a-z]/.test(password) },
    { label: 'Pelo menos 1 número', valid: /\d/.test(password) },
  ];
}

export function eloCategory(elo: number): string {
  if (elo < 800) return 'Iniciante';
  if (elo < 1000) return 'Aprendiz';
  if (elo < 1200) return 'Intermediário';
  if (elo < 1400) return 'Avançado';
  if (elo < 1600) return 'Competidor';
  if (elo < 1800) return 'Especialista';
  if (elo < 2000) return 'Candidato a Mestre';
  if (elo < 2200) return 'Mestre';
  return 'Mestre Elite';
}

export function calculateElo(
  currentElo: number,
  opponentElo: number,
  score: 0 | 0.5 | 1,
  kFactor = 32,
): number {
  const expected = 1 / (1 + 10 ** ((opponentElo - currentElo) / 400));
  return Math.max(0, Math.round(currentElo + kFactor * (score - expected)));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function encodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBytes(encoded: string): Uint8Array {
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
}

async function passwordDigest(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const digest = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(digest));
}

function readAccounts(): PlayerProfile[] {
  const raw = window.localStorage.getItem(ACCOUNT_STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Os dados locais das contas estão inválidos.');
  return parsed as PlayerProfile[];
}

function writeAccounts(accounts: PlayerProfile[]): void {
  window.localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(accounts));
}

function sameHex(left: string, right: string): boolean {
  const leftBytes = hexToBytes(left);
  const rightBytes = hexToBytes(right);
  if (leftBytes.length !== rightBytes.length) return false;
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

function setSession(profile: PlayerProfile, keepSignedIn: boolean): void {
  window.sessionStorage.removeItem(ACCOUNT_SESSION_KEY);
  window.localStorage.removeItem(ACCOUNT_REMEMBER_KEY);
  if (keepSignedIn) {
    window.localStorage.setItem(ACCOUNT_REMEMBER_KEY, profile.id);
  } else {
    window.sessionStorage.setItem(ACCOUNT_SESSION_KEY, profile.id);
  }
}

export async function createAccount(input: {
  username: string;
  email: string;
  password: string;
  acceptedTerms: boolean;
  keepSignedIn: boolean;
}): Promise<PlayerProfile> {
  const username = input.username.trim();
  const email = input.email.trim().toLowerCase();
  if (username.length < 3 || username.length > 24) {
    throw new Error('O nome de usuário deve ter entre 3 e 24 caracteres.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Digite um endereço de e-mail válido.');
  }
  if (!input.acceptedTerms) throw new Error('É necessário aceitar os Termos de Uso e a Política de Privacidade.');
  if (passwordRequirements(input.password).some((requirement) => !requirement.valid)) {
    throw new Error('A senha ainda não atende a todos os requisitos.');
  }

  const accounts = readAccounts();
  if (accounts.some((profile) => profile.username.toLocaleLowerCase() === username.toLocaleLowerCase())) {
    throw new Error('Esse nome de usuário já está em uso neste navegador.');
  }
  if (accounts.some((profile) => profile.email === email)) {
    throw new Error('Esse e-mail já está cadastrado neste navegador.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const profile: PlayerProfile = {
    id: crypto.randomUUID(),
    username,
    email,
    passwordSalt: encodeBytes(salt),
    passwordHash: await passwordDigest(input.password, salt),
    createdAt: new Date().toISOString(),
    avatar: null,
    displayName: username,
    elo: 800,
    bestElo: 800,
    wins: 0,
    losses: 0,
    draws: 0,
    accuracyTotal: 0,
    accuracyGames: 0,
    preferredBotId: null,
    keepSignedIn: input.keepSignedIn,
  };
  writeAccounts([...accounts, profile]);
  setSession(profile, input.keepSignedIn);
  return profile;
}

export async function loginAccount(
  emailOrUsername: string,
  password: string,
  keepSignedIn: boolean,
): Promise<PlayerProfile> {
  const identity = emailOrUsername.trim().toLocaleLowerCase();
  const profile = readAccounts().find(
    (account) => account.email === identity || account.username.toLocaleLowerCase() === identity,
  );
  if (!profile || !sameHex(
    profile.passwordHash,
    await passwordDigest(password, decodeBytes(profile.passwordSalt)),
  )) {
    throw new Error('Usuário/e-mail ou senha incorretos.');
  }
  setSession({ ...profile, keepSignedIn }, keepSignedIn);
  return { ...profile, keepSignedIn };
}

export function loadSessionProfile(): PlayerProfile | null {
  const id = window.localStorage.getItem(ACCOUNT_REMEMBER_KEY) ??
    window.sessionStorage.getItem(ACCOUNT_SESSION_KEY);
  if (!id) return null;
  return readAccounts().find((profile) => profile.id === id) ?? null;
}

export function logoutAccount(): void {
  window.sessionStorage.removeItem(ACCOUNT_SESSION_KEY);
  window.localStorage.removeItem(ACCOUNT_REMEMBER_KEY);
}

export function updateProfile(
  id: string,
  updates: { displayName: string; avatar?: string | null },
): PlayerProfile {
  const displayName = updates.displayName.trim();
  if (displayName.length < 2 || displayName.length > 32) {
    throw new Error('O nome do jogador deve ter entre 2 e 32 caracteres.');
  }
  const accounts = readAccounts();
  let updated: PlayerProfile | undefined;
  const next = accounts.map((profile) => {
    if (profile.id !== id) return profile;
    updated = {
      ...profile,
      displayName,
      ...(Object.prototype.hasOwnProperty.call(updates, 'avatar') ? { avatar: updates.avatar ?? null } : {}),
    };
    return updated;
  });
  if (!updated) throw new Error('A conta local não foi encontrada.');
  writeAccounts(next);
  return updated;
}

export function recordGameResult(
  id: string,
  score: 0 | 0.5 | 1,
  opponentElo: number | null,
): PlayerProfile {
  const accounts = readAccounts();
  let updated: PlayerProfile | undefined;
  const next = accounts.map((profile) => {
    if (profile.id !== id) return profile;
    const elo = opponentElo === null
      ? profile.elo
      : calculateElo(profile.elo, opponentElo, score);
    updated = {
      ...profile,
      elo,
      bestElo: Math.max(profile.bestElo, elo),
      wins: profile.wins + (score === 1 ? 1 : 0),
      losses: profile.losses + (score === 0 ? 1 : 0),
      draws: profile.draws + (score === 0.5 ? 1 : 0),
    };
    return updated;
  });
  if (!updated) throw new Error('A conta local não foi encontrada.');
  writeAccounts(next);
  return updated;
}

export function updateBotPreference(
  id: string,
  botId: PersonalityBotId | null,
): PlayerProfile {
  const accounts = readAccounts();
  let updated: PlayerProfile | undefined;
  const next = accounts.map((profile) => {
    if (profile.id !== id) return profile;
    updated = { ...profile, preferredBotId: botId };
    return updated;
  });
  if (!updated) throw new Error('A conta local não foi encontrada.');
  writeAccounts(next);
  return updated;
}

export function publicProfile(profile: PlayerProfile): PublicPlayerProfile {
  return {
    username: profile.username,
    name: profile.displayName,
    elo: profile.elo,
    eloCategory: eloCategory(profile.elo),
    averageAccuracy: profile.accuracyGames > 0
      ? profile.accuracyTotal / profile.accuracyGames
      : null,
    wins: profile.wins,
    losses: profile.losses,
    draws: profile.draws,
    avatar: profile.avatar,
  };
}
