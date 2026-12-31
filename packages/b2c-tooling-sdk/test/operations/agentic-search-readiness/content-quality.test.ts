/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  descriptionContent,
  contentHasValue,
  isPlaceholder,
} from '../../../src/operations/agentic-search-readiness/content-text.js';
import {
  createCatalog,
  createDataset,
  createSite,
  type Dataset,
  type Product,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {buildProduct, checksById, type ProductInit} from './catalog-test-helper.js';

function product(productId = 'p', init: ProductInit = {}): Product {
  return buildProduct(productId, 'catalog.xml', 'catalog', init);
}

function dataset(...rows: Product[]): Dataset {
  return createDataset({catalogs: [createCatalog({catalogId: 'catalog', source: 'catalog.xml', products: rows})]});
}

describe('search-readiness content text', () => {
  it('does not treat empty HTML and invisible-only content as readable text', () => {
    for (const value of [
      '<p></p>',
      '<p>&nbsp;<br>\u200b\ufeff\u2060</p>',
      '<!-- text -->',
      '<script>useful looking text</script>',
      '<style>body { color: red }</style>',
      '<template>Not rendered</template>',
      '\u200c\u200d',
    ]) {
      expect(descriptionContent(value).text, value).to.equal('');
      expect(contentHasValue('short-description', value), value).to.equal(false);
    }
  });

  it('preserves valid text, entities, blocks and Unicode', () => {
    const value = '<p>暖かい 👩‍👩‍👧‍👦 <b>coat</b></p><p>Wool &amp; cotton</p>';
    expect(descriptionContent(value).text).to.equal('暖かい 👩‍👩‍👧‍👦 coat Wool & cotton');
    expect(contentHasValue('long-description', value)).to.equal(true);
  });

  it('does not interpret names and custom values as HTML', () => {
    for (const field of ['display-name', 'sizeGuide']) {
      expect(contentHasValue(field, '<Size>'), field).to.equal(true);
      expect(contentHasValue(field, '<p></p>'), field).to.equal(true);
    }
    expect(descriptionContent('Age < 10 & size > 2').text).to.equal('Age < 10 & size > 2');
  });

  it('treats media without text as present but not readable', () => {
    for (const value of [
      '<img src="coat.jpg" alt="Coat">',
      '<video><source src="coat.mp4"></video>',
      '<iframe src="https://example.invalid/video"></iframe>',
      '<svg><path d="M0 0"/></svg>',
    ]) {
      expect(descriptionContent(value).text, value).to.equal('');
      expect(descriptionContent(value).hasMedia, value).to.equal(true);
      expect(contentHasValue('short-description', value), value).to.equal(true);
    }
  });

  it('does not count hidden content and media', () => {
    for (const value of [
      '<span hidden>Text</span>',
      '<div style="display: none"><img src="x"></div>',
      '<script><img src="x"></script>',
      '<span style="visibility: hidden">Text</span>',
    ]) {
      expect(descriptionContent(value).text, value).to.equal('');
      expect(descriptionContent(value).hasMedia, value).to.equal(false);
    }
    expect(descriptionContent('<span hidden>Text</span>Actual details').text).to.equal('Actual details');
  });

  it('keeps escaped markup as literal text', () => {
    expect(descriptionContent('&lt;size&gt; &amp; &lt;color&gt;').text).to.equal('<size> & <color>');
  });

  it('matches placeholders exactly and narrowly', () => {
    expect(isPlaceholder('  LoReM   Ipsum. ')).to.equal(true);
    expect(isPlaceholder('TODO')).to.equal(true);
    expect(isPlaceholder('TODO notebook with checklist pages')).to.equal(false);
    expect(isPlaceholder('N/A')).to.equal(false);
  });

  it('does not fold Unicode variants into placeholder text', () => {
    expect(isPlaceholder('de\u017fcription goes here')).to.equal(false);
  });
});

describe('search-readiness content quality', () => {
  it('does not let a markup-only description prove required content missing', () => {
    for (const value of ['<p></p>', '<p>&nbsp;</p>', '<script>text</script>', '<!-- description -->']) {
      const result = checksById(
        dataset(product('p', {productType: 'standalone', shortDescriptions: {'en-us': value}})),
      );
      expect(result['content_short_description_coverage'].status, value).to.equal('passed');
      expect(result['content_placeholder'].status, value).to.equal('passed');
    }
  });

  it('requests review for a media-only description instead of a missing-content correction', () => {
    const result = checksById(dataset(product('p', {shortDescriptions: {'en-us': '<img src="details.jpg">'}})));
    expect(result['content_short_description_coverage'].status).to.equal('passed');
    expect(result['content_media_only'].status).to.equal('review');
    expect(result['content_media_only'].definition.recommendation).to.include('intentional');
  });

  it('reviews a placeholder only and lets HTML wrap it', () => {
    const result = checksById(dataset(product('p', {shortDescriptions: {'en-us': '<p>TODO</p>'}})));
    expect(result['content_short_description_coverage'].status).to.equal('passed');
    expect(result['content_placeholder'].status).to.equal('review');
    expect(result['content_placeholder'].description).to.equal(result['content_placeholder'].definition.description);
  });

  it('does not flag a valid description that contains a placeholder word', () => {
    const result = checksById(
      dataset(product('p', {shortDescriptions: {'en-us': 'TODO notebook with checklist pages 👩‍💻'}})),
    );
    expect(result['content_placeholder'].status).to.equal('passed');
    expect(result['content_media_only'].status).to.equal('passed');
  });

  it('does not treat media with useful text as media-only', () => {
    const result = checksById(
      dataset(product('p', {shortDescriptions: {'en-us': '<p>A warm coat</p><img src="coat.jpg">'}})),
    );
    expect(result['content_media_only'].status).to.equal('passed');
  });

  it('reviews present values without a content policy and without claiming required content', () => {
    const result = checksById(dataset(product('p', {shortDescriptions: {'en-us': 'TODO'}})));
    expect(result['content_placeholder'].status).to.equal('review');
    expect(result['content_placeholder'].description).to.equal(result['content_placeholder'].definition.description);
    expect(result['content_short_description_coverage'].status).to.equal('passed');
    expect(result['content_short_description_coverage'].findings).to.deep.equal([]);
  });

  it('does not establish a locale fallback from blank HTML and default text', () => {
    const result = checksById(
      dataset(product('p', {shortDescriptions: {'en-us': '<p>&nbsp;</p>', default: 'Real details'}})),
    );
    expect(result['content_short_description_coverage'].status).to.equal('passed');
    expect(result['content_placeholder'].status).to.equal('passed');
  });

  it('uses the master fallback for a group but reviews its own media', () => {
    for (const [description, expected] of [
      ['<p></p>', 'passed'],
      ['<img src="details.jpg">', 'review'],
    ]) {
      const data = dataset(
        product('master', {variationGroups: ['group'], shortDescriptions: {'en-us': 'Real details'}}),
        product('group', {variants: ['variant'], shortDescriptions: {'en-us': description}}),
        product('variant'),
      );
      const result = checksById(data);
      expect(result['content_short_description_coverage'].status, description).to.equal('passed');
      expect(result['content_media_only'].status, description).to.equal(expected);
    }
  });

  it('detects an HTML description that repeats the literal name', () => {
    let result = checksById(
      dataset(product('p', {names: {'en-us': 'Wool coat'}, shortDescriptions: {'en-us': '<p>Wool coat</p>'}})),
    );
    expect(result['description_equals_name'].status).to.equal('review');
    result = checksById(
      dataset(product('p', {names: {'en-us': '<Size>'}, shortDescriptions: {'en-us': 'Actual details'}})),
    );
    expect(result['description_equals_name'].status).to.equal('passed');
  });

  it('does not turn conflicting definitions into quality actions', () => {
    const data = dataset(
      product('p', {shortDescriptions: {'en-us': 'TODO'}, contentConflicts: ['short-description:en-us']}),
    );
    const result = checksById(data);
    expect(result['content_placeholder'].status).to.equal('not_assessed');
    expect(result['content_placeholder'].findings).to.deep.equal([]);
  });

  it('does not infer site activation from local source observations', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'master',
          source: 'master.xml',
          products: [
            buildProduct('other', 'master.xml', 'master', {shortDescriptions: {'en-us': 'TODO'}}),
            buildProduct('ours', 'master.xml', 'master', {shortDescriptions: {'en-us': 'Actual details'}}),
          ],
        }),
        createCatalog({
          catalogId: 'store',
          source: 'store.xml',
          products: [buildProduct('ours', 'store.xml', 'store')],
        }),
      ],
      sites: [createSite({siteId: 'SiteUS', source: 'site.xml', catalogId: 'store'})],
    });
    let result = checksById(data, {siteId: 'SiteUS', catalogIds: ['master', 'store']});
    expect(result['content_placeholder'].status).to.equal('review');
    result = checksById(dataset(product('p', {online: {default: 'false'}, shortDescriptions: {'en-us': 'TODO'}})));
    expect(result['content_placeholder'].status).to.equal('review');
  });

  it('keeps quality rules unassessed for an empty dataset', () => {
    const result = checksById(createDataset());
    for (const key of ['content_placeholder', 'content_media_only']) {
      expect(result[key].status, key).to.equal('not_assessed');
    }
  });
});
