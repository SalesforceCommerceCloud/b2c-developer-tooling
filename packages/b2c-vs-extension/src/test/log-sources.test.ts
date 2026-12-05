/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import * as assert from 'assert';
import * as path from 'node:path';
import {
  explorerSourceRefs,
  resolvedFrames,
  SourceResolver,
  sourceSearchQuery,
  splitRemotePath,
} from '../logs/log-sources.js';
import {
  applyQuery,
  describeQuery,
  isMeaningfulQuery,
  MAX_RECENT_SEARCHES,
  parseSavedSearch,
  pushRecent,
  queryFromForm,
  queryKey,
} from '../webview-ui/logs-explorer/saved-searches.js';

const root = path.resolve('/work/project');
const cartridges = [
  {name: 'app_custom', src: path.join(root, 'cartridges/app_custom'), dest: 'app_custom'},
  {name: 'int_pay', src: path.join(root, 'cartridges/int_pay'), dest: 'int_pay'},
];
const files = new Set([
  path.join(root, 'cartridges/app_custom/cartridge/controllers/Cart.js'),
  path.join(root, 'cartridges/int_pay/cartridge/scripts/hooks/authorize.js'),
]);

function resolver(seen: string[] = []) {
  return new SourceResolver(cartridges, (file) => {
    seen.push(file);
    return files.has(file);
  });
}

const MESSAGE = [
  'TypeError: Cannot read property "id" from undefined',
  '\tat app_custom/cartridge/controllers/Cart.js:93 (show)',
  '\tat int_pay/cartridge/scripts/hooks/authorize.js:12',
  '\tat app_storefront_base/cartridge/controllers/Cart.js:40',
  '\tat app_custom/cartridge/controllers/Cart.js:93 (show)',
].join('\n');

suite('Log sources', () => {
  test('marks references in the workspace with their relative path', () => {
    const refs = explorerSourceRefs(MESSAGE, resolver(), root);
    assert.strictEqual(refs.length, 4);
    assert.strictEqual(refs[0].remotePath, 'app_custom/cartridge/controllers/Cart.js');
    assert.strictEqual(refs[0].line, 93);
    assert.strictEqual(refs[0].function, 'show');
    assert.strictEqual(refs[0].local, 'cartridges/app_custom/cartridge/controllers/Cart.js');
    assert.strictEqual(
      MESSAGE.slice(refs[0].start, refs[0].locationEnd),
      'app_custom/cartridge/controllers/Cart.js:93',
    );
    assert.strictEqual(refs[2].local, undefined, 'a cartridge that is not in the workspace');
  });

  test('checks each file once', () => {
    const seen: string[] = [];
    explorerSourceRefs(MESSAGE, resolver(seen), root);
    assert.strictEqual(seen.length, new Set(seen).size);
  });

  test('lists local frames once each, top first', () => {
    const frames = resolvedFrames(MESSAGE, resolver());
    assert.deepStrictEqual(
      frames.map((f) => [path.relative(root, f.file).split(path.sep).join('/'), f.line]),
      [
        ['cartridges/app_custom/cartridge/controllers/Cart.js', 93],
        ['cartridges/int_pay/cartridge/scripts/hooks/authorize.js', 12],
      ],
    );
  });

  test('splits a remote path into cartridge and path', () => {
    assert.deepStrictEqual(splitRemotePath('app_custom/cartridge/a.js'), {
      cartridge: 'app_custom',
      path: 'cartridge/a.js',
    });
    assert.strictEqual(splitRemotePath('a.js'), undefined);
    assert.strictEqual(splitRemotePath('app_custom/'), undefined);
  });

  test('builds an LCQL query for a file or a line', () => {
    assert.strictEqual(
      sourceSearchQuery('app_custom/cartridge/a.js'),
      'stackTrace:"app_custom/cartridge/a.js" OR text:"app_custom/cartridge/a.js"',
    );
    assert.strictEqual(
      sourceSearchQuery('app_custom/cartridge/a.js', 9),
      'stackTrace:"app_custom/cartridge/a.js:9" OR text:"app_custom/cartridge/a.js#9" OR text:"app_custom/cartridge/a.js:9"',
    );
    assert.strictEqual(sourceSearchQuery('a/"b".js'), 'stackTrace:"a/\\"b\\".js" OR text:"a/\\"b\\".js"');
  });
});

suite('Saved log searches', () => {
  const form = {
    search: '  checkout  ',
    levels: ['ERROR'],
    filters: [{field: 'category' as const, value: 'payment'}],
    window: '24h',
    count: 500,
  };

  test('saves a relative window unless asked to keep a fixed range', () => {
    assert.deepStrictEqual(queryFromForm(form), {
      search: 'checkout',
      levels: ['ERROR'],
      filters: [{field: 'category', value: 'payment'}],
      window: '24h',
    });
    const fixed = {...form, from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z'};
    assert.strictEqual(queryFromForm(fixed).window, '24h');
    assert.deepStrictEqual(
      [queryFromForm(fixed, {keepTime: true}).from, queryFromForm(fixed, {keepTime: true}).window],
      ['2026-01-01T00:00:00Z', undefined],
    );
  });

  test('applies a search, keeping the time range and severities when it has none', () => {
    const current = {...form, from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z'};
    const next = applyQuery(current, {search: 'x', lcql: true});
    assert.strictEqual(next.search, 'x');
    assert.strictEqual(next.lcql, true);
    assert.deepStrictEqual(next.filters, []);
    assert.deepStrictEqual(next.levels, ['ERROR']);
    assert.strictEqual(next.from, current.from);
    assert.strictEqual(next.count, 500);

    const relative = applyQuery(current, {search: 'x', window: '7d', levels: []});
    assert.strictEqual(relative.window, '7d');
    assert.strictEqual(relative.from, undefined);
    assert.deepStrictEqual(relative.levels, []);
  });

  test('identifies the same search regardless of order and time', () => {
    const a = queryKey({search: 's', levels: ['WARN', 'ERROR'], window: '1h'});
    const b = queryKey({search: 's', levels: ['ERROR', 'WARN'], window: '7d'});
    assert.strictEqual(a, b);
    assert.notStrictEqual(a, queryKey({search: 's', lcql: true, levels: ['ERROR', 'WARN']}));
  });

  test('keeps recent searches unique, newest first, without a time range', () => {
    let recent = pushRecent([], {search: 'a', window: '1h'});
    recent = pushRecent(recent, {search: 'b'});
    recent = pushRecent(recent, {search: 'a', window: '7d'});
    assert.deepStrictEqual(recent, [{search: 'a'}, {search: 'b'}]);
    for (let i = 0; i < 30; i++) recent = pushRecent(recent, {search: `q${i}`});
    assert.strictEqual(recent.length, MAX_RECENT_SEARCHES);
    assert.strictEqual(isMeaningfulQuery({levels: ['ERROR'], window: '1h'}), false);
    assert.strictEqual(isMeaningfulQuery({filters: [{field: 'thread', value: 't'}]}), true);
  });

  test('reads shared searches from settings, dropping invalid fields', () => {
    assert.strictEqual(parseSavedSearch({search: 'x'}), undefined);
    assert.deepStrictEqual(
      parseSavedSearch({
        name: ' Payment errors ',
        search: 'authorize',
        levels: ['error'],
        filters: [{field: 'category', value: 'pay'}, {field: 'bogus', value: 'x'}, {field: 'thread'}],
        window: '24H',
        lcql: 'yes',
      }),
      {
        name: 'Payment errors',
        search: 'authorize',
        levels: ['ERROR'],
        filters: [{field: 'category', value: 'pay'}],
        window: '24h',
      },
    );
    assert.strictEqual(parseSavedSearch({name: 'n', window: 'yesterday'})?.window, undefined);
  });

  test('describes a search', () => {
    assert.strictEqual(
      describeQuery({search: 'x', filters: [{field: 'thread', value: 't', exclude: true}], window: '1h'}),
      '“x” · −thread:t · last 1h',
    );
    assert.strictEqual(describeQuery({}), 'All entries');
  });
});
