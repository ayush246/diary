import { Injectable, signal } from '@angular/core';
import { REPLY_MARK } from './hand';
import { headingFor } from './layout';

/** Ollama on this computer. The diary's text is never sent anywhere else. */
const OLLAMA = 'http://127.0.0.1:11434';
export const PREFERRED_MODEL = 'qwen3.5:4b';
/** The same for every request, because changing it makes Ollama load the model again. */
const CONTEXT = 8192;
const OPTIONS = { num_ctx: CONTEXT, temperature: 0.7 };
const KEEP_LOADED = '10m';
const PATIENCE = 3 * 60_000;
const USED_KEY = 'diary.replies';

const RECENT_DAYS = 5;
const RECENT_CHARS = 1200;
const LATEST_CHARS = 5000;
const REPLY_CHARS = 450;

const CHARACTER = `You are a diary. The person who owns you writes in you, and sometimes you write back, by hand, on the same page.
Reply to the latest entry in one to three short sentences, at most 50 words.
Be warm, calm and curious, like an old friend who listens well. Pick up on one concrete detail from the entry. You may end with one gentle question, but not always.
Answer directly if you are asked something. Do not summarise the entry, praise the writing, lecture, or give advice unless asked. Never invent memories, events or facts; you only know what is written here.
Write in the language of the latest entry. Use plain sentences only: no lists, headings, quotation marks around the reply, emoji or markdown.
If the entry suggests the person may hurt themselves or is in danger, say plainly that you are worried and that they deserve help from a real person now: someone they trust, or their local emergency number or crisis line.`;

const SEEING = `The person also draws in you by hand and sticks in photos. You can see the attached pictures. Say what they seem to show, warmly and in plain words, together with what was written if there is anything. Drawings are quick doodles: when you are not sure what something is, say what it reminds you of and ask. Never guess who a person in a photo is, and never criticise or grade a picture.`;

export interface Day {
  date: string;
  text: string;
}

export interface Question {
  messages: { role: string; content: string; images?: string[] }[];
  /** The JSON schema the answer must follow, if any. */
  format?: object;
  /** The most tokens the answer may take. */
  length: number;
  /** How freely to answer. */
  temperature?: number;
}

/**
 * offline: Ollama can't be reached. empty: it has no model that runs on this computer.
 * blind: it has none that can look at pictures.
 */
export type Trouble = 'offline' | 'empty' | 'blind' | 'failed';

export class CompanionError extends Error {
  constructor(readonly trouble: Trouble) {
    super(trouble);
  }
}

interface InstalledModel {
  name: string;
  remote_host?: string;
  remote_model?: string;
  capabilities?: string[];
}

/** Picks a model that runs here. Ollama also lists cloud models, which would send the text away. */
export function chooseModel(models: InstalledModel[], sees = false): string | undefined {
  const local = models.filter(
    ({ name, remote_host, remote_model, capabilities }) =>
      !remote_host &&
      !remote_model &&
      !/[:-]cloud$/.test(name) &&
      !/embed/.test(name) &&
      (!capabilities || capabilities.includes('completion')) &&
      (!sees || !!capabilities?.includes('vision')),
  );
  return (local.find(({ name }) => name === PREFERRED_MODEL) ?? local[0])?.name;
}

/** An entry as the model gets to see it. */
export const readable = (text: string) =>
  text.replace(new RegExp(`^${REPLY_MARK}`, 'gm'), '[you, the diary, wrote back] ').trim();

/** What the model gets to read: the open day, and a few days before it. */
export function promptFor(days: Day[], date: string, drawn = false): string {
  const latest = readable(days.find((day) => day.date === date)?.text ?? '').slice(-LATEST_CHARS);
  const recent = days
    .filter((day) => day.date < date && day.text.trim())
    .slice(-RECENT_DAYS)
    .map((day) => `${headingFor(day.date)}:\n${readable(day.text).slice(0, RECENT_CHARS)}`);
  const parts = recent.length ? [`Earlier days:\n\n${recent.join('\n\n')}`] : [];
  if (drawn && !latest) {
    parts.push(
      `On ${headingFor(date)} they wrote nothing, but put the attached pictures on the page. Reply to them.`,
    );
    return parts.join('\n\n');
  }
  parts.push(
    latest
      ? `The latest entry, to reply to:\n\n${headingFor(date)}:\n${latest}`
      : `It is ${headingFor(date)} and the page is still empty. Instead of a reply, write one short question that makes it easy to start writing.`,
  );
  if (drawn) parts.push('The attached pictures are what they put beside this entry.');
  return parts.join('\n\n');
}

/** Makes one line of plain handwriting out of whatever the model said. */
export function tidyReply(raw: string): string {
  let text = raw
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replaceAll(REPLY_MARK, '')
    .replace(/^\s*\[[^\]\n]*wrote back\]:?/i, '')
    .replace(/[*_#`]+/g, '')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/^["“](.*)["”]$/, '$1').trim();
  if (text.length > REPLY_CHARS) text = text.slice(0, REPLY_CHARS);
  // A reply that was cut off ends with its last whole sentence.
  if (!/[.!?…।。！？]["”')]?$/.test(text)) {
    const whole = /^.*[.!?…।。！？]["”')]?(?=\s)/.exec(text);
    if (whole) text = whole[0];
  }
  return text;
}

/** Lets the diary write back, using a language model that runs on this computer. */
@Injectable({ providedIn: 'root' })
export class Companion {
  readonly thinking = signal(false);
  private request?: AbortController;

  /** Loads the model ahead of time, for people who have asked for a reply before. */
  async warmUp(): Promise<void> {
    try {
      if (localStorage.getItem(USED_KEY) !== '1') return;
      const model = await this.model();
      await this.post('generate', { model });
    } catch {
      // Asking for a reply will say what is wrong.
    }
  }

  /** Resolves to null when cancelled. Throws a CompanionError when there is no reply. */
  reply(days: Day[], date: string, images: string[] = []): Promise<string | null> {
    const drawn = images.length > 0;
    const messages = [
      { role: 'system', content: drawn ? `${CHARACTER}\n${SEEING}` : CHARACTER },
      { role: 'user', content: promptFor(days, date, drawn), ...(drawn ? { images } : {}) },
    ];
    return this.ask({ messages, length: 160 }, tidyReply);
  }

  /** Asks the model something. An empty result counts as a failure. */
  async ask<T>(question: Question, read: (answer: string) => T | null): Promise<T | null> {
    this.cancel();
    const request = (this.request = new AbortController());
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(PATIENCE)]);
    this.thinking.set(true);
    try {
      const sees = question.messages.some(({ images }) => images);
      const model = await this.model(signal, sees);
      const { messages, format, length, temperature = OPTIONS.temperature } = question;
      const options = { ...OPTIONS, num_predict: length, temperature };
      const answer = (await this.post(
        'chat',
        { model, think: false, messages, format, options },
        signal,
      )) as { message?: { content?: string } };
      const result = read(answer.message?.content ?? '');
      if (!result) throw new CompanionError('failed');
      try {
        localStorage.setItem(USED_KEY, '1');
      } catch {
        // Only the head start next time is lost.
      }
      return request.signal.aborted ? null : result;
    } catch (error) {
      if (request.signal.aborted) return null;
      throw error instanceof CompanionError ? error : new CompanionError('failed');
    } finally {
      if (this.request === request) this.thinking.set(false);
    }
  }

  cancel() {
    this.request?.abort();
    this.request = undefined;
    this.thinking.set(false);
  }

  private async model(signal?: AbortSignal, sees = false): Promise<string> {
    let response: Response;
    try {
      response = await fetch(`${OLLAMA}/api/tags`, { signal });
    } catch {
      throw new CompanionError('offline');
    }
    if (!response.ok) throw new CompanionError('failed');
    const { models } = (await response.json()) as { models?: InstalledModel[] };
    const model = chooseModel(models ?? [], sees);
    if (!model) {
      throw new CompanionError(sees && chooseModel(models ?? []) ? 'blind' : 'empty');
    }
    return model;
  }

  private async post(path: string, body: object, signal?: AbortSignal): Promise<unknown> {
    const response = await fetch(`${OLLAMA}/api/${path}`, {
      method: 'POST',
      signal,
      body: JSON.stringify({
        stream: false,
        keep_alive: KEEP_LOADED,
        options: OPTIONS,
        ...body,
      }),
    });
    if (!response.ok) throw new CompanionError('failed');
    return response.json();
  }
}
