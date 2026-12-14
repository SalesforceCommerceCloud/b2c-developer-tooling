/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import sinon from 'sinon';
import AgenticSearchQuestionnaireCheck from '../../../src/commands/agentic-search/questionnaire/check.js';
import AgenticSearchQuestionnaireComplete from '../../../src/commands/agentic-search/questionnaire/complete.js';
import AgenticSearchQuestionnaireRead from '../../../src/commands/agentic-search/questionnaire/read.js';
import AgenticSearchQuestionnaireReport from '../../../src/commands/agentic-search/questionnaire/report.js';
import {
  expectError,
  makeCommandThrowOnError,
  stubCommandConfigAndLogger,
  stubJsonEnabled,
} from '../../helpers/test-setup.js';

const FIXTURES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../skills/b2c-cli/skills/b2c-acs-questionnaire/evals/files',
);
const COMPLETE = path.join(FIXTURES, 'questionnaire-complete.md');
const WITH_GAPS = path.join(FIXTURES, 'questionnaire-with-gaps.md');
const DATE = '2026-12-13';

type CommandClass =
  | typeof AgenticSearchQuestionnaireCheck
  | typeof AgenticSearchQuestionnaireComplete
  | typeof AgenticSearchQuestionnaireRead
  | typeof AgenticSearchQuestionnaireReport;

function createCommand(Command: CommandClass, form: string, flags: Record<string, unknown> = {}) {
  const command = new Command([], {} as any) as any;
  stubCommandConfigAndLogger(command);
  makeCommandThrowOnError(command);
  stubJsonEnabled(command, true);
  command.args = {form};
  command.flags = {date: DATE, ...flags};
  return command;
}

describe('agentic-search questionnaire', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'b2c-agentic-search-questionnaire-'));
  });

  afterEach(async () => {
    sinon.restore();
    await fs.rm(dir, {recursive: true, force: true});
  });

  it('read returns the form with the password redacted', async () => {
    const doc = await createCommand(AgenticSearchQuestionnaireRead, WITH_GAPS).run();
    expect(doc.sections.length).to.be.greaterThan(5);
    expect(JSON.stringify(doc)).to.include('<provided, redacted>');
    expect(JSON.stringify(doc)).to.not.include('Winter-Demo-2026');
  });

  it('read reports a missing file without a stack trace', async () => {
    await expectError(
      () => createCommand(AgenticSearchQuestionnaireRead, path.join(dir, 'nope.docx')).run(),
      /nope\.docx/,
    );
  });

  it('check uses chat answers and decisions', async () => {
    const answers = path.join(dir, 'chat-answers.md');
    await fs.writeFile(
      answers,
      '| Date | Ref | Field | Question | Form said | Answer | Given by |\n| --- | --- | --- | --- | --- | --- | --- |\n| 2026-12-13 | 1.4 | abtest.tool | A/B testing tool | (blank) | Added: Example Tool | PM |\n',
    );
    const decisions = path.join(dir, 'decisions.json');
    await fs.writeFile(decisions, JSON.stringify({fields: {'activity.source': {status: 'complete'}}}));

    const before = await createCommand(AgenticSearchQuestionnaireCheck, WITH_GAPS).run();
    expect(before.fields.find((f: any) => f.id === 'abtest.tool').status).to.equal('missing');

    const after = await createCommand(AgenticSearchQuestionnaireCheck, WITH_GAPS, {answers, decisions}).run();
    expect(after.fields.find((f: any) => f.id === 'abtest.tool')).to.include({status: 'complete', source: 'chat'});
    expect(after.fields.find((f: any) => f.id === 'activity.source')).to.include({
      status: 'complete',
      source: 'decision',
    });
  });

  it('check rejects a malformed decisions file and a bad date', async () => {
    const decisions = path.join(dir, 'decisions.json');
    await fs.writeFile(decisions, '{not json');
    await expectError(
      () => createCommand(AgenticSearchQuestionnaireCheck, WITH_GAPS, {decisions}).run(),
      /not valid JSON/,
    );
    await expectError(
      () => createCommand(AgenticSearchQuestionnaireCheck, WITH_GAPS, {date: '13/12/2026'}).run(),
      /YYYY-MM-DD/,
    );
  });

  it('report writes a new HTML file each run', async () => {
    const first = await createCommand(AgenticSearchQuestionnaireReport, WITH_GAPS, {'output-dir': dir}).run();
    const second = await createCommand(AgenticSearchQuestionnaireReport, WITH_GAPS, {'output-dir': dir}).run();
    expect(path.basename(first.file)).to.equal('validation-report-2026-12-13.html');
    expect(path.basename(second.file)).to.equal('validation-report-2026-12-13-2.html');
    const html = await fs.readFile(first.file, 'utf8');
    expect(html).to.include('Form incomplete');
    expect(html).to.not.include('Winter-Demo-2026');
  });

  it('complete refuses an incomplete form and writes nothing', async () => {
    await expectError(
      () => createCommand(AgenticSearchQuestionnaireComplete, WITH_GAPS, {'output-dir': dir, force: false}).run(),
      /incomplete/,
    );
    expect(await fs.readdir(dir)).to.deep.equal([]);
  });

  it('complete writes Word and HTML copies and does not overwrite without --force', async () => {
    const result = await createCommand(AgenticSearchQuestionnaireComplete, COMPLETE, {
      'output-dir': dir,
      force: false,
    }).run();
    expect(path.basename(result.docx)).to.equal('questionnaire-completed.docx');
    expect((await fs.readFile(result.docx)).subarray(0, 2).toString()).to.equal('PK');
    expect(await fs.readFile(result.html, 'utf8')).to.include('<table border="1">');

    await expectError(
      () => createCommand(AgenticSearchQuestionnaireComplete, COMPLETE, {'output-dir': dir, force: false}).run(),
      /--force/,
    );
    await createCommand(AgenticSearchQuestionnaireComplete, COMPLETE, {'output-dir': dir, force: true}).run();
  });
});
