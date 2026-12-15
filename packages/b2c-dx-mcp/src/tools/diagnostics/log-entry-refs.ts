/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

const REF = /^e\d+$/;

/**
 * Short references (`e1`, `e2`, ...) to Logs API entries for the life of the server. A logEntryId is
 * about 400 characters of base64, which costs more tokens than most entries' messages; tool results
 * carry a ref instead, and `logs_get_entry` resolves it. Keeps the newest {@link capacity} refs.
 */
export class LogEntryRefs {
  private readonly byId = new Map<string, string>();
  private readonly byRef = new Map<string, string>();
  private next = 1;

  constructor(private readonly capacity = 10_000) {}

  /** The ref for a logEntryId, the same one each time it is seen. */
  add(logEntryId: string): string {
    const existing = this.byId.get(logEntryId);
    if (existing) return existing;
    const ref = `e${this.next++}`;
    this.byId.set(logEntryId, ref);
    this.byRef.set(ref, logEntryId);
    if (this.byRef.size > this.capacity) {
      const [oldRef, oldId] = this.byRef.entries().next().value as [string, string];
      this.byRef.delete(oldRef);
      this.byId.delete(oldId);
    }
    return ref;
  }

  /**
   * The logEntryId for a ref; any other value is taken to be a logEntryId already (for example from
   * `b2c logs search --json`). Throws for a ref this server did not issue or no longer keeps.
   */
  resolve(refOrId: string): string {
    const id = this.byRef.get(refOrId);
    if (id) return id;
    if (REF.test(refOrId)) {
      throw new Error(`Unknown ref ${refOrId}: refs last only for this server session. Search for the entry again.`);
    }
    return refOrId;
  }
}
