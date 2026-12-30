import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CHART_TYPES, validateChartConfig, parseChartConfig, hasChartData,
  normalizeChartConfig, configToDelimited, parseDelimited, parseJsonData,
  recommendations, applyTemplate, describeChart, STARTER_CHARTS,
} from './config.js';

describe('Charts — config validation & normalization', () => {
  it('validates all 8 supported chart types and rejects bad configs', () => {
    assert.equal(CHART_TYPES.length, 8);
    for (const type of CHART_TYPES) {
      const cfg = validateChartConfig({ type, data: { labels: ['A'], datasets: [{ data: [1] }] } });
      assert.equal(cfg.type, type);
    }
    assert.throws(() => validateChartConfig({ type: 'unknown', data: { datasets: [] } }));
    assert.throws(() => validateChartConfig({ type: 'bar', data: {} }));
  });

  it('normalizes colors, segmentColors, gradients, and dark mode styling', () => {
    const raw = {
      type: 'line',
      data: {
        labels: ['Jan', 'Feb', 'Mar'],
        datasets: [{
          label: 'Growth',
          data: [10, 20, 15],
          borderColor: '2563eb',
          segmentColors: ['#16a34a', '#dc2626'],
          backgroundGradient: { colors: ['#2563eb', 'transparent'], direction: 'vertical' },
        }],
      },
    };
    const norm = normalizeChartConfig(raw, true, false, 'ocean');
    assert.equal(norm.type, 'line');
    assert.equal(norm.options.color, '#e5e7eb');
    assert.equal(typeof norm.data.datasets[0].backgroundColor, 'function');
    assert.equal(typeof norm.data.datasets[0].segment.borderColor, 'function');
    assert.equal(norm.data.datasets[0].fill, 'origin');
  });

  it('parses CSV, TSV, and JSON records cleanly', () => {
    const csv = 'Month,Sales,Costs\nJan,$100,$60\nFeb,$140,$75';
    const { config, total } = parseDelimited(csv);
    assert.equal(total, 2);
    assert.deepEqual(config.data.labels, ['Jan', 'Feb']);
    assert.deepEqual(config.data.datasets[0].data, [100, 140]);
    assert.deepEqual(config.data.datasets[1].data, [60, 75]);

    const tsv = configToDelimited(config);
    assert.ok(tsv.includes('Month') === false && tsv.includes('Label\tSales\tCosts'));

    const json = JSON.stringify([{ city: 'NYC', pop: 8.3 }, { city: 'LA', pop: 3.9 }]);
    const jRes = parseJsonData(json);
    assert.equal(jRes.total, 2);
    assert.deepEqual(jRes.config.data.labels, ['NYC', 'LA']);
    assert.deepEqual(jRes.config.data.datasets[0].data, [8.3, 3.9]);
  });

  it('produces review recommendations and applies templates preserving data', () => {
    const pie = {
      type: 'pie',
      data: {
        labels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
        datasets: [{ label: 'Share', data: [1, 2, 3, 4, 5, 6, 7, 8] }],
      },
    };
    const notes = recommendations(pie);
    assert.ok(notes.some((n) => n.tone === 'warning' && n.text.includes('seven slices')));

    const converted = applyTemplate(STARTER_CHARTS.revenue.config, 'line');
    assert.equal(converted.type, 'line');
    assert.equal(converted.data.datasets.length, 2);
    assert.equal(hasChartData(converted), true);

    const desc = describeChart(converted);
    assert.equal(desc.type, 'line');
    assert.equal(desc.label_count, 4);
    assert.equal(parseChartConfig('{bad').error !== null, true);
  });
});
