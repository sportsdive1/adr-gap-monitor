import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePositiveInput, calculateManual } from '../assets/calculator.js';

test('parsePositiveInput accepts formatted positive numbers and rejects invalid values', () => {
  assert.equal(parsePositiveInput('200,000원'), 200000);
  assert.equal(parsePositiveInput(' $20.50 '), 20.5);
  assert.equal(parsePositiveInput(1350.25), 1350.25);
  for (const bad of ['', '   ', '0', '-10', 'abc', NaN, Infinity, null, undefined]) {
    assert.equal(parsePositiveInput(bad), null, String(bad));
  }
});

test('calculateManual computes bidirectional conversion for SK Hynix, guide example, and fractional ratios', () => {
  const sk = calculateManual({ krPrice: '200,000', usPrice: '20', fx: '1,350', ratio: '0.1' });
  assert.ok(sk);
  assert.equal(Math.round(sk.impliedKrw), 270000);
  assert.equal(Number(sk.fairAdr.toFixed(4)), Number((20000 / 1350).toFixed(4)));
  assert.equal(Number(sk.adrGap.toFixed(2)), 35.0);

  const guide = calculateManual({ krPrice: 130000, usPrice: 55, fx: 1300, ratio: 0.5 });
  assert.equal(guide.fairAdr, 50);
  assert.equal(guide.impliedKrw, 143000);
  assert.equal(Number(guide.adrGap.toFixed(2)), 10.0);
  assert.equal(Number(Math.abs(guide.koreaGap).toFixed(2)), 9.09);

  assert.equal(calculateManual({ krPrice: '0', usPrice: '20', fx: '1350', ratio: '0.1' }), null);
  assert.equal(calculateManual({ krPrice: '200000', usPrice: '', fx: '1350', ratio: '0.1' }), null);
});
