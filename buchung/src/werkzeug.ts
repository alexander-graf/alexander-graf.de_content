// Kleinigkeiten, die Buchung und Portal gemeinsam brauchen.

export class Fehler extends Error {
  mehr: Record<string, unknown>;
  status: number;
  constructor(meldung: string, mehr: Record<string, unknown> = {}, status = 400) {
    super(meldung);
    this.mehr = mehr;
    this.status = status;
  }
}

export const jetzt = () => Math.floor(Date.now() / 1000);

// Nur eine Buchung oder Absage gleichzeitig, sonst bekämen zwei Menschen dieselbe Zeit.
let kette: Promise<unknown> = Promise.resolve();
export function nacheinander<T>(f: () => Promise<T>): Promise<T> {
  const p = kette.then(f, f);
  kette = p.catch(() => {});
  return p;
}

// Einfache Bremse je IP und Zweck: höchstens <max> Versuche pro Stunde.
const versuche = new Map<string, number[]>();
export function bremse(ip: string, zweck: string, max: number, meldung: string): void {
  const t = Date.now();
  const schluessel = `${zweck} ${ip}`;
  const liste = (versuche.get(schluessel) ?? []).filter((x) => t - x < 3600_000);
  if (liste.length >= max) throw new Fehler(meldung, {}, 429);
  liste.push(t);
  versuche.set(schluessel, liste);
}

export function text(v: unknown, max: number, mehrzeilig = false): string {
  let s = String(v ?? "").trim();
  if (!mehrzeilig) s = s.replace(/[\r\n]+/g, " ");
  return s.slice(0, max);
}
