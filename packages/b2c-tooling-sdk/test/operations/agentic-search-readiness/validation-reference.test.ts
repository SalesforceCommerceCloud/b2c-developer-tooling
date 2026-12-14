/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect} from 'chai';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {GROUPS} from '../../../src/operations/agentic-search-readiness/priorities.js';

const REFERENCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../skills/b2c-cli/skills/b2c-agentic-search-readiness/references/VALIDATIONS.md',
);

function escape(value: string): string {
  return value.replaceAll('|', String.raw`\|`).replaceAll('\n', ' ');
}

/** The reference's sections: each group heading followed by one table row per check, in definition order. */
function expectedSections(): string[] {
  const sections: string[] = [];
  for (const [group, heading] of GROUPS) {
    const definitions = [...CHECK_DEFINITIONS.values()].filter((definition) => definition.group === group);
    if (definitions.length === 0) continue;
    const rows = definitions.map((definition) => {
      const code =
        definition.errorCode === definition.validationId
          ? definition.errorCode
          : `${definition.errorCode} (\`${definition.validationId}\`)`;
      return `| ${[code, definition.title, definition.reviewPolicy.potentialImpact].map(escape).join(' | ')} |`;
    });
    sections.push(
      [`## ${heading}`, '', '| Error code | What is checked | Potential impact |', '| --- | --- | --- |', ...rows].join(
        '\n',
      ),
    );
  }
  return sections;
}

describe('operations/agentic-search-readiness validation reference', () => {
  const reference = fs.readFileSync(REFERENCE, 'utf8');

  it('states the number of checks', () => {
    expect(reference).to.include(`This version has ${CHECK_DEFINITIONS.size} native BM data checks.`);
  });

  it('lists every check with its title and potential impact, grouped as the report groups them', () => {
    let position = 0;
    for (const section of expectedSections()) {
      const found = reference.indexOf(section, position);
      expect(found, `section out of date or out of order:\n${section.split('\n')[0]}`).to.be.greaterThan(-1);
      position = found + section.length;
    }
  });

  it('lists no check the rules do not define', () => {
    const listed = [...reference.matchAll(/`(SRC-[A-Z0-9-]+)`/g)].map((match) => match[1]);
    const unknown = listed.filter((id) => !CHECK_DEFINITIONS.has(id));
    expect(unknown).to.deep.equal([]);
  });
});
