/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {createInterface, type Interface} from 'node:readline';

/** Asks questions in the terminal for `b2c search storefront run`. */
export interface StorefrontPrompt {
  /** Asks a question and returns the line typed. */
  ask(question: string): Promise<string>;
  /** Stops reading the terminal until the next question. */
  close(): void;
}

/**
 * One reader for the whole run, so lines pasted at once (a list of queries) are queued, not lost.
 *
 * @param input - The terminal input
 * @param output - The terminal output
 * @returns The prompt
 */
export function createStorefrontPrompt(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): StorefrontPrompt {
  let reader: (Interface & {closedOnPurpose?: boolean}) | undefined;
  let readerClosed = false;
  let waiting: ((line: string) => void) | null = null;
  const pendingLines: string[] = [];

  function open(): Interface & {closedOnPurpose?: boolean} {
    const r = createInterface({input, output, terminal: true}) as Interface & {closedOnPurpose?: boolean};
    r.on('line', (line: string) => {
      if (waiting) {
        const w = waiting;
        waiting = null;
        w(line);
      } else pendingLines.push(line);
    });
    r.on('close', () => {
      // Closed by close() (between questions) is not the end of the input.
      if (r.closedOnPurpose) return;
      readerClosed = true;
      if (waiting) waiting('');
    });
    return r;
  }

  const ask = (question: string): Promise<string> => {
    reader ??= open();
    const r = reader;
    return new Promise((resolve) => {
      const done = (line: string) => resolve(line);
      r.setPrompt(question);
      r.prompt();
      // An empty line typed before this question (a pasted answer ending in a line break, or Enter
      // pressed twice) is not an answer to it.
      while (pendingLines.length > 0 && !pendingLines[0].trim()) pendingLines.shift();
      if (pendingLines.length > 0) done(pendingLines.shift()!);
      else if (readerClosed) done('');
      else waiting = done;
    });
  };

  return {
    ask,
    close() {
      if (reader) reader.closedOnPurpose = true;
      reader?.close();
      reader = undefined;
    },
  };
}
